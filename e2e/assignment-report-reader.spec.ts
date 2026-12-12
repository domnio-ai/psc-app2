// The assignment report reader: a contents panel that follows the reading, reading progress,
// a quiet note for unwritten sections, and every contributor credited under Prepared by.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";
import { createStartedTask } from "./support/task-report";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
const SUFFIX = globalThis.crypto.randomUUID().slice(0, 8);
const REPORT_TITLE = `Reader check report ${SUFFIX}`;
const TASK_TITLE = `Reader source task ${SUFFIX}`;
let reportId: string;

const paragraphs = (topic: string, count: number) =>
  Array.from({ length: count }, (_, index) => `<p>${topic} paragraph ${index + 1}. The county teams reported steady progress against the plan, with staffing and budget the main constraints raised in the quarter.</p>`).join("");

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV], max: 2 });
  const sections = [
    ["summary", "Summary", paragraphs("Summary", 3)],
    ["background", "Background", paragraphs("Background", 6)],
    ["findings", "Findings", paragraphs("Findings", 8)],
    ["recommendations", "Recommendations", "<p></p>"],
    ["annex", "Annex", paragraphs("Annex", 4)],
  ] as const;
  const template = (
    await pool.query(
      `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
       VALUES ($1, 'E2E reader report', 'Assignment', $2, 'Approved') RETURNING id`,
      [`reader-e2e-${SUFFIX}`, JSON.stringify(sections.map(([key, title]) => ({ key, title })))],
    )
  ).rows[0];
  reportId = String(
    (
      await pool.query(
        `INSERT INTO generated_documents(template_id, template_version, context, context_id, title, reference, created_by, reviewer_id, status)
         VALUES ($1, 1, 'Assignment', $2, $3, $4, $5, $6, 'Submitted') RETURNING id`,
        [template.id, seed.assignmentId, REPORT_TITLE, `ASG-READER-${SUFFIX}`, seed.users.owner.id, seed.users.reviewer.id],
      )
    ).rows[0].id,
  );
  for (const [order, [key, title, content]] of sections.entries()) {
    await pool.query(
      `INSERT INTO generated_document_sections(document_id, section_key, title, section_order, content, section_status)
       VALUES ($1, $2, $3, $4, $5, 'Complete')`,
      [reportId, key, title, order + 1, content],
    );
  }
  // The member's task report went into this assignment report: they are credited for it.
  const taskId = await createStartedTask(pool, seed, TASK_TITLE);
  await pool.query("UPDATE assignment_tasks SET owner_id=$2 WHERE id=$1", [taskId, seed.users.member.id]);
  await pool.query(
    `INSERT INTO assignment_report_sources(document_id, task_id, task_title, task_owner_id, task_owner_name)
     VALUES ($1, $2, $3, $4, 'Test member')`,
    [reportId, taskId, TASK_TITLE, seed.users.member.id],
  );
});

test.afterAll(async () => { await pool?.end(); });

test("the reader has a contents panel, reading progress, unwritten-section notes and full credit", async ({ browser }) => {
  await pool.query(
    `INSERT INTO notifications(user_id, title, body, entity_type, entity_id) VALUES ($1, $2, 'Open the report', 'generated_document', $3)`,
    [seed.users.reviewer.id, `Reader ${SUFFIX}`, reportId],
  );
  const context = await browser.newContext({ viewport: { width: 1500, height: 920 } });
  const page = await context.newPage();
  await loginAs(page, seed, "reviewer");
  await page.goto("/notifications");
  await page.getByRole("button", { name: new RegExp(`Reader ${SUFFIX}`) }).click();
  await page.locator('aside[aria-label="Notification preview"] button.primary').click();

  const reader = page.getByRole("region", { name: "Assignment Report reader" });
  await expect(reader).toBeVisible({ timeout: 30_000 });
  await expect(reader.getByRole("combobox", { name: "Go to section" })).toHaveCount(0);

  const contents = reader.getByRole("navigation", { name: "Report contents" });
  await expect(contents.getByRole("button")).toHaveCount(5);
  await expect(contents.getByRole("button", { name: /Recommendations/ })).toContainText("not written");
  await expect(contents).toContainText("4 of 5 sections written");
  await expect(reader.locator(".reader-unwritten")).toHaveText("This section has not been written yet.");

  // Prepared by credits the author and the officer whose task report was used.
  const credit = reader.locator(".reader-prepared-by");
  await expect(credit).toContainText("Test owner");
  await expect(credit).toContainText("Lead author");
  await expect(credit).toContainText("Test member");
  await expect(credit).toContainText(/Task contributor.*Reader source task/);
  await page.screenshot({ path: "test-results/look/reader-top.png" });

  // Going to a section scrolls the paper and marks it current; progress moves.
  await contents.getByRole("button", { name: /Findings/ }).click();
  await expect(contents.getByRole("button", { name: /Findings/ })).toHaveAttribute("aria-current", "location");
  await expect.poll(async () => Number(await contents.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeGreaterThan(20);
  await page.waitForTimeout(800);
  await page.screenshot({ path: "test-results/look/reader-findings.png" });

  await context.close();
});
