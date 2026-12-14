// A research report opens in the live A4 editor: the lead and a researcher edit it at once,
// and an assigned reviewer reads it without being able to edit.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Role, type Seed } from "./support/stack";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
const SUFFIX = globalThis.crypto.randomUUID().slice(0, 8);
const PROJECT_TITLE = `Registry study ${SUFFIX}`;
let projectId: string;

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  projectId = String(
    (
      await pool.query("INSERT INTO research_projects(title, lead_id, status) VALUES ($1, $2, 'Active') RETURNING id", [
        PROJECT_TITLE,
        seed.users.owner.id,
      ])
    ).rows[0].id,
  );
  await pool.query("INSERT INTO research_collaborators(project_id, user_id, role) VALUES ($1, $2, 'Researcher')", [projectId, seed.users.member.id]);
  await pool.query("INSERT INTO research_reviewers(project_id, reviewer_id, assigned_by) VALUES ($1, $2, $3)", [
    projectId,
    seed.users.reviewer.id,
    seed.users.owner.id,
  ]);
  for (const [order, key, title, content, ownerId] of [
    [1, "executive-summary", "Executive Summary", "<p>Stored research summary written before the live editor.</p>", seed.users.owner.id],
    [2, "findings", "Findings", "<p>Stored research findings paragraph.</p>", seed.users.member.id],
  ]) {
    await pool.query(
      `INSERT INTO research_report_sections(project_id, section_key, title, section_order, content, owner_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'In Progress')`,
      [projectId, key, title, order, content, ownerId],
    );
  }
});

test.afterAll(async () => {
  await pool?.end();
});

/** Signs in as `role` and opens the project's report through its address. */
async function openReport(browser: Browser, role: Role, status: "Saved" | "Read-only" = "Saved") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page: Page = await context.newPage();
  await loginAs(page, seed, role);
  await page.goto(`/research/${projectId}/report`);
  await expect(page.getByTestId("live-document-status")).toHaveText(status, { timeout: 30_000 });
  return { context, page, editor: page.getByRole("textbox", { name: /editor$/ }) };
}

test("a research report opens in the live editor and the lead and a researcher edit it at once", async ({ browser }) => {
  test.setTimeout(180_000);
  const lead = await openReport(browser, "owner");
  await expect(lead.editor).toContainText("Stored research summary written before the live editor.");
  await expect(lead.editor).toContainText("Stored research findings paragraph.");
  await expect(lead.editor).toHaveAttribute("contenteditable", "true");
  await expect(lead.page.getByRole("navigation", { name: "Menu" })).toBeVisible();

  const researcher = await openReport(browser, "member");
  await expect(researcher.editor).toHaveAttribute("contenteditable", "true");
  await researcher.editor.getByText("Stored research findings paragraph.").click();
  await researcher.page.keyboard.press("End");
  await researcher.page.keyboard.insertText(" Added by a researcher.");
  await expect(lead.editor).toContainText("Added by a researcher.", { timeout: 20_000 });
  await expect(researcher.page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 20_000 });

  // The collab server stores the document a moment after the last edit.
  await expect
    .poll(
      async () =>
        String(
          (
            await pool.query(
              "SELECT s.content_text FROM document_state s JOIN documents d ON d.id=s.document_id WHERE d.kind='research_report' AND d.entity_id=$1",
              [projectId],
            )
          ).rows[0]?.content_text,
        ),
      { timeout: 30_000 },
    )
    .toContain("Added by a researcher.");
  await researcher.context.close();
  await lead.context.close();
});

test("an assigned reviewer reads the research report but cannot edit it", async ({ browser }) => {
  test.setTimeout(120_000);
  const reviewer = await openReport(browser, "reviewer", "Read-only");
  await expect(reviewer.editor).toContainText("Stored research summary written before the live editor.");
  await expect(reviewer.editor).toHaveAttribute("contenteditable", "false");
  await reviewer.context.close();
});
