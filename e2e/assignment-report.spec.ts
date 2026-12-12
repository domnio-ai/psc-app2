// An assignment report opens in the live A4 editor; two people edit it at once.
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
const REPORT_TITLE = `County delivery assignment report ${SUFFIX}`;
let reportId: string;

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  const template = (
    await pool.query(
      `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
       VALUES ($1, 'E2E assignment report', 'Assignment', $2, 'Approved') RETURNING id`,
      [`assignment-e2e-${SUFFIX}`, JSON.stringify([{ key: "summary", title: "Summary" }, { key: "findings", title: "Findings" }])],
    )
  ).rows[0];
  reportId = String(
    (
      await pool.query(
        `INSERT INTO generated_documents(template_id, template_version, context, context_id, title, reference, created_by)
         VALUES ($1, 1, 'Assignment', $2, $3, $4, $5) RETURNING id`,
        [template.id, seed.assignmentId, REPORT_TITLE, `ASG-E2E-${SUFFIX}`, seed.users.owner.id],
      )
    ).rows[0].id,
  );
  for (const [order, key, title, content] of [
    [1, "summary", "Summary", "<p>Stored summary written before the live editor.</p>"],
    [2, "findings", "Findings", "<p>Stored findings paragraph.</p>"],
  ]) {
    await pool.query(
      `INSERT INTO generated_document_sections(document_id, section_key, title, section_order, content, section_status)
       VALUES ($1, $2, $3, $4, $5, 'In Progress')`,
      [reportId, key, title, order, content],
    );
  }
  // The member owns a section, so they may edit the report too.
  await pool.query("UPDATE generated_document_sections SET owner_id=$2 WHERE document_id=$1 AND section_key='findings'", [reportId, seed.users.member.id]);
});

test.afterAll(async () => {
  await pool?.end();
});

/** Signs in as `role` and opens the report from a notification about it. */
async function openReport(browser: Browser, role: Role) {
  await pool.query(
    `INSERT INTO notifications(user_id, title, body, entity_type, entity_id) VALUES ($1, $2, 'Open the report', 'generated_document', $3)`,
    [seed.users[role].id, `Report ${SUFFIX} for ${role}`, reportId],
  );
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page: Page = await context.newPage();
  await loginAs(page, seed, role);
  await page.goto("/notifications");
  await page.getByRole("button", { name: new RegExp(`Report ${SUFFIX} for ${role}`) }).click();
  await page.locator('aside[aria-label="Notification preview"] button.primary').click();
  await expect(page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 30_000 });
  return { context, page, editor: page.getByRole("textbox", { name: /editor$/ }) };
}

test("an assignment report opens in the live editor and two people edit it at once", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await openReport(browser, "owner");
  await expect(owner.editor).toContainText("Stored summary written before the live editor.");
  await expect(owner.editor).toContainText("Stored findings paragraph.");
  await expect(owner.page.getByRole("navigation", { name: "Menu" })).toBeVisible();

  const member = await openReport(browser, "member");
  await member.editor.getByText("Stored findings paragraph.").click();
  await member.page.keyboard.press("End");
  await member.page.keyboard.insertText(" Added by a section owner.");
  await expect(owner.editor).toContainText("Added by a section owner.", { timeout: 20_000 });
  await expect(member.page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 20_000 });

  // The collab server stores the document a moment after the last edit.
  await expect
    .poll(
      async () =>
        String(
          (
            await pool.query(
              "SELECT s.content_text FROM document_state s JOIN documents d ON d.id=s.document_id WHERE d.kind='assignment_report' AND d.entity_id=$1",
              [reportId],
            )
          ).rows[0]?.content_text,
        ),
      { timeout: 30_000 },
    )
    .toContain("Added by a section owner.");
  await member.context.close();
  await owner.context.close();
});
