// Task 10: task reports on the live editor, through the real task workspace.
// The owner writes with no Save button, submits (open editors turn read-only within 2 s, A7),
// the reviewer reads and decides, approval keeps an approve snapshot and the final PDF holds the
// text, and an assignment member only ever reads the report (A11).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, loginSession, seedFile, type Role, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport } from "./support/task-report";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
const suffix = globalThis.crypto.randomUUID().slice(0, 8);
const TASK_TITLE = `Live report task ${suffix}`;
const TEMPLATE = {
  name: `Field note ${suffix}`,
  sections: [
    { key: `background-${suffix}`, title: "Background" },
    { key: `findings-${suffix}`, title: "Findings" },
  ],
};
const BACKGROUND_TEXT = `Background typed live ${suffix}`;
const FINDINGS_TEXT = `Findings typed live ${suffix}`;
let taskId: string;
let templateId: string;

const READ_ONLY_SUBMITTED = "Read-only: submitted for review";

const documentRow = async () =>
  (await pool.query("SELECT id, locked FROM documents WHERE kind='task_report' AND entity_id=$1", [taskId])).rows[0];
const api = async (page: Page, role: Role, method: "GET" | "POST", url: string, data?: unknown) => {
  const { token } = await loginSession(page, seed, role);
  const response = await page.request.fetch(`${seed.apiUrl}${url}`, { method, headers: { Authorization: `Bearer ${token}` }, data });
  expect(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return response;
};

/** Opens the task's report in the task workspace as the owner; waits until the editor is synced. */
async function openReport(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await loginAs(page, seed, "owner");
  const { editor } = await openTaskReport(page, TASK_TITLE);
  return { page, editor, close: () => context.close() };
}

/** The task report is submitted from its preview, as users do: Preview, then Submit to Reviewer. */
async function submitFromPreview(page: Page) {
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  // The workspace (with a Submit button of its own) is aria-hidden behind the preview.
  await page.getByRole("button", { name: "Submit to Reviewer", exact: true }).click();
  // The review workflow asks the author to confirm that the report locks once submitted.
  const confirm = page.getByRole("alertdialog", { name: /Submit this task report for review/ });
  await confirm.getByRole("checkbox", { name: /report locks once submitted/ }).check();
  await confirm.getByRole("button", { name: "Submit to reviewer", exact: true }).click();
}

const sectionBody = (page: Page, title: string) =>
  page.locator("section[data-report-section]", { has: page.locator("h2[data-section-title]", { hasText: title }) }).locator("p").first();

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  templateId = String(
    (
      await pool.query(
        `INSERT INTO document_templates(template_key, name, context, sections, governance_status, active)
         VALUES ($1, $2, 'Assignment', $3, 'Approved', TRUE) RETURNING id`,
        [`task-e2e-${suffix}`, TEMPLATE.name, JSON.stringify(TEMPLATE.sections)],
      )
    ).rows[0].id,
  );
  // A task of its own (the seeded task is shared with other specs), already started.
  taskId = await createStartedTask(pool, seed, TASK_TITLE);
});

test.afterAll(async () => {
  await pool?.end();
});

test.describe.serial("task reports on the live editor", () => {
  test("the owner picks a template and types in two sections; after a reload the text is there, with no Save button", async ({ browser }) => {
    const { page, close } = await openReport(browser);
    await expect(page.getByRole("button", { name: /Save Draft/ })).toHaveCount(0);

    // With no template yet, the template picker is open in the outline.
    await page.getByRole("combobox", { name: "Document template" }).selectOption(templateId);
    const dialog = page.getByRole("dialog", { name: "Change template" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Change template" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Template changed." })).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    await sectionBody(page, "Background").click();
    await page.keyboard.type(BACKGROUND_TEXT);
    await sectionBody(page, "Findings").click();
    await page.keyboard.type(FINDINGS_TEXT);
    await expect(page.getByTestId("live-document-status")).toHaveText("Saved");
    const outline = page.getByRole("complementary", { name: "Task report outline" });
    await expect(outline.getByRole("button", { name: /Background/ })).toBeVisible();
    await expect(outline.getByRole("button", { name: /Findings/ })).toBeVisible();
    await close();

    const reopened = await openReport(browser);
    await expect(sectionBody(reopened.page, "Background")).toHaveText(BACKGROUND_TEXT);
    await expect(sectionBody(reopened.page, "Findings")).toHaveText(FINDINGS_TEXT);
    expect((await pool.query("SELECT template_id FROM documents WHERE entity_id=$1", [taskId])).rows[0].template_id).toBe(templateId);
    await reopened.close();
  });

  test("an assignment member gets the report read-only (A11)", async ({ browser }) => {
    // An assignment member: the task list does not show colleagues' tasks, but asking for the
    // document directly gives read access only (the collab service refuses their changes:
    // backend/test/live-collab.test.js).
    const memberPage = await browser.newPage();
    const opened = await (
      await api(memberPage, "member", "POST", `/assignments/${seed.assignmentId}/tasks/${taskId}/report-document`, {})
    ).json();
    expect(opened.access).toBe("read");
    await memberPage.close();

  });

  test("submit: the reviewer sees the text, and an open editor turns read-only within 2 s (A7); changes requested unlock it", async ({ browser }) => {
    const submitter = await openReport(browser);
    const watcher = await openReport(browser);
    await submitFromPreview(submitter.page);
    const submittedAt = Date.now();
    await expect(watcher.page.getByTestId("live-document-status")).toHaveText(READ_ONLY_SUBMITTED, {
      timeout: Math.max(1, 2_000 - (Date.now() - submittedAt)),
    });
    expect((await documentRow()).locked).toBe(true);

    const reviewerPage = await browser.newPage();
    const view = await (await api(reviewerPage, "reviewer", "GET", `/assignments/${seed.assignmentId}/tasks/${taskId}/contribution-report`)).json();
    expect(view.html).toContain(BACKGROUND_TEXT);
    expect(view.html).toContain(FINDINGS_TEXT);
    expect(view.html).toContain("Test owner (Lead author)");
    const submitted = (await pool.query("SELECT html FROM document_snapshots WHERE document_id=$1 AND reason='submit'", [(await documentRow()).id])).rows;
    expect(submitted).toHaveLength(1);
    expect(submitted[0].html).toContain(FINDINGS_TEXT);

    // The reviewer opens the submitted task: it opens on the submitted report and the decision.
    const reviewerContext = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const reviewer = await reviewerContext.newPage();
    await loginAs(reviewer, seed, "reviewer");
    await reviewer.goto("/tasks/workspace");
    await reviewer.getByRole("button", { name: "For Review", exact: true }).click();
    await reviewer.locator("article.standalone-task-row", { hasText: `TASK: ${TASK_TITLE}` }).getByRole("button", { name: "Review Task" }).click();
    const submittedReport = reviewer.frameLocator('iframe[title="Task contribution report preview"]').locator("body");
    await expect(submittedReport).toContainText(BACKGROUND_TEXT);
    await expect(submittedReport).toContainText(FINDINGS_TEXT);
    await reviewer.getByPlaceholder(/describe corrections required/).fill("Add a recommendation.");
    await reviewer.getByRole("button", { name: "Request Changes" }).click();
    await expect.poll(async () => (await documentRow()).locked).toBe(false);
    await reviewerContext.close();

    // The owner's open editor becomes editable again.
    await expect(watcher.page.getByTestId("live-document-status")).toHaveText("Saved");
    await sectionBody(watcher.page, "Findings").click();
    await watcher.page.keyboard.press("End");
    await watcher.page.keyboard.type(" Revised.");
    await expect(watcher.page.getByTestId("live-document-status")).toHaveText("Saved");
    await reviewerPage.close();
    await submitter.close();
    await watcher.close();
  });

  test("approval keeps an approve snapshot, and the final PDF holds the text", async ({ browser }) => {
    const owner = await openReport(browser);
    await submitFromPreview(owner.page);
    await expect(owner.page.getByTestId("live-document-status")).toHaveCount(0);
    await owner.close();

    const reviewerPage = await browser.newPage();
    await api(reviewerPage, "reviewer", "POST", `/assignments/${seed.assignmentId}/tasks/${taskId}/contribution-review`, { decision: "Approved" });
    const approve = (await pool.query("SELECT html FROM document_snapshots WHERE document_id=$1 AND reason='approve'", [(await documentRow()).id])).rows;
    expect(approve).toHaveLength(1);
    expect(approve[0].html).toContain(`${FINDINGS_TEXT} Revised.`);

    const finalised = await (await api(reviewerPage, "reviewer", "POST", `/assignments/${seed.assignmentId}/tasks/${taskId}/contribution-finalize`)).json();
    const pdfVersion = (
      await pool.query(
        `SELECT id FROM knowledge_versions WHERE knowledge_id=$1 AND (mime_type='application/pdf' OR original_name ILIKE '%.pdf') ORDER BY version_number DESC LIMIT 1`,
        [finalised.repository_document_id],
      )
    ).rows[0];
    expect(pdfVersion, "the final report is published as a PDF").toBeTruthy();
    const pdf = await (await api(reviewerPage, "reviewer", "GET", `/knowledge/versions/${pdfVersion.id}/download`)).body();
    const text = await pdfText(pdf);
    expect(text).toContain(BACKGROUND_TEXT);
    expect(text).toContain(`${FINDINGS_TEXT} Revised.`);
    // The final report credits its contributors under Prepared by.
    expect(text).toContain("Prepared by");
    expect(text).toContain("Lead author");
    await reviewerPage.close();
  });
});

/** The text of every page of a PDF, with whitespace squashed. */
async function pdfText(bytes: Buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  const parts: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    parts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return parts.join(" ").replace(/\s+/g, " ");
}
