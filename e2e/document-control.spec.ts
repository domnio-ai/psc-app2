// Document control credits every contributor: the owner writes, a manager co-edits, and both are
// named under "Prepared by" with what they did; the same credit reaches Reports & Analytics.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, loginSession, seedFile, type Role, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport, taskReportDocumentId } from "./support/task-report";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");
const TITLE = `Credit task ${globalThis.crypto.randomUUID().slice(0, 8)}`;

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };

async function signedIn(browser: Browser, role: Role) {
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await context.newPage();
  await loginAs(page, seed, role);
  return { page, close: () => context.close() };
}

async function typeAtEnd(page: Page, text: string) {
  const editor = page.getByRole("textbox", { name: /editor$/ });
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text, { delay: 20 });
  await expect(page.getByTestId("live-document-status")).toHaveText("Saved");
}

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV], max: 2 });
});
test.afterAll(async () => { await pool?.end(); });

test("the owner and a co-editing manager are both credited, in the report and in Reports & Analytics", async ({ browser }) => {
  const taskId = await createStartedTask(pool, seed, TITLE);
  const owner = await signedIn(browser, "owner");
  await openTaskReport(owner.page, TITLE);
  await typeAtEnd(owner.page, "Owner wrote the first findings.");
  const manager = await signedIn(browser, "manager");
  await openTaskReport(manager.page, TITLE, "Saved", { asManager: true });
  await typeAtEnd(manager.page, " Manager added context.");
  const documentId = await taskReportDocumentId(pool, taskId);

  // Both are in the edit log once the collab server has stored their edits.
  const { token } = await loginSession(owner.page, seed, "owner");
  const contributors = async () => {
    const response = await owner.page.request.get(`${seed.apiUrl}/documents/${documentId}/contributors`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.ok()).toBe(true);
    return (await response.json()).contributors as { id: string; role: string; edits: number; contribution: string }[];
  };
  await expect.poll(async () => (await contributors()).map((person) => `${person.id}:${person.role}:${person.edits > 0}`).sort(), { timeout: 30_000 })
    .toEqual([`${seed.users.manager.id}:Co-author:true`, `${seed.users.owner.id}:Lead author:true`].sort());

  // The first page names both under Prepared by, lead author first.
  await owner.page.reload();
  await openTaskReport(owner.page, TITLE);
  const control = owner.page.getByRole("region", { name: "Document control" });
  await expect(control.getByRole("heading", { name: "Prepared by" })).toBeVisible();
  const rows = control.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Test owner");
  await expect(rows.nth(0)).toContainText("Lead author");
  await expect(rows.nth(1)).toContainText("Test manager");
  await expect(rows.nth(1)).toContainText(/Co-author.*edit/);
  await expect(control.getByText(/^TSK-[0-9A-F]{8}$/)).toBeVisible();

  // The report preview (and so the submitted copy) credits both, with what each did.
  const preview = await owner.page.request.post(`${seed.apiUrl}/assignments/${seed.assignmentId}/tasks/${taskId}/contribution-preview`, { headers: { Authorization: `Bearer ${token}` }, data: {} });
  expect(preview.ok(), await preview.text()).toBe(true);
  const previewHtml = String((await preview.json()).html);
  expect(previewHtml).toContain("Test owner (Lead author), Test manager (Co-author)");
  expect(previewHtml).toMatch(/<table class="app2-credit-table">[\s\S]*Test manager[\s\S]*Co-author[\s\S]*edit/);

  // Reports & Analytics counts the owner's authored report for the manager's team view.
  const managerSession = await loginSession(manager.page, seed, "manager");
  const intelligence = await (await manager.page.request.get(`${seed.apiUrl}/report-intelligence`, { headers: { Authorization: `Bearer ${managerSession.token}` } })).json();
  const ownerRow = intelligence.people.find((person: { id: string }) => person.id === seed.users.owner.id);
  expect(ownerRow.reports_authored).toBeGreaterThanOrEqual(1);

  await owner.close();
  await manager.close();
});
