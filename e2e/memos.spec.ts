// Memos: started from the Document Repository, written in the live editor, approved by each approver
// in turn (read-only for them), and published to the Repository on the last approval.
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
const SUBJECT = `Saturday registry opening ${SUFFIX}`;
const BODY = `The registry will open on Saturdays to clear the backlog ${SUFFIX}.`;

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
});

test.afterAll(async () => {
  await pool?.end();
});

/** Signs in as `role` and opens the Document Repository. */
async function openRepository(browser: Browser, role: Role) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page: Page = await context.newPage();
  await loginAs(page, seed, role);
  await page.goto("/documents/workspace");
  await expect(page.getByRole("region", { name: "Memos" })).toBeVisible({ timeout: 30_000 });
  return { context, page, editor: page.getByRole("textbox", { name: /editor$/ }) };
}

const memoRow = async () =>
  (await pool.query("SELECT * FROM memos WHERE subject=$1", [SUBJECT])).rows[0];

test("a memo is written live, approved in order and published to the Repository", async ({ browser }) => {
  test.setTimeout(240_000);

  // The author starts the memo from the Repository with two approvers.
  const author = await openRepository(browser, "owner");
  await author.page.getByRole("button", { name: "+ New memo" }).click();
  const form = author.page.getByRole("dialog", { name: "New memo" });
  await form.getByLabel("Subject").fill(SUBJECT);
  await form.getByLabel("To", { exact: true }).fill("The Secretary/CEO");
  await form.getByLabel("Add an approver").selectOption({ label: "Test reviewer — Researcher, Test Division" });
  await form.getByRole("button", { name: "Add approver" }).click();
  await form.getByLabel("Add an approver").selectOption({ label: "Test manager — Deputy Director, Test Division" });
  await form.getByRole("button", { name: "Add approver" }).click();
  await form.getByRole("button", { name: "Create and open memo" }).click();

  await expect(author.page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 30_000 });
  await expect(author.editor).toHaveAttribute("contenteditable", "true");
  await expect(author.editor).toContainText("Purpose");
  await author.editor.getByText("Purpose").click();
  await author.page.keyboard.press("End");
  await author.page.keyboard.press("Enter");
  await author.page.keyboard.insertText(BODY);
  await expect(author.page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 20_000 });
  await expect
    .poll(
      async () =>
        String(
          (
            await pool.query(
              "SELECT s.content_text FROM document_state s JOIN documents d ON d.id=s.document_id JOIN memos m ON m.id=d.entity_id WHERE d.kind='memo' AND m.subject=$1",
              [SUBJECT],
            )
          ).rows[0]?.content_text,
        ),
      { timeout: 30_000 },
    )
    .toContain(BODY);

  const panel = author.page.getByRole("complementary", { name: "Memo details and approval" });
  await panel.getByRole("button", { name: "Submit for approval" }).click();
  const confirm = author.page.getByRole("alertdialog", { name: "Submit this memo for approval?" });
  await confirm.getByRole("checkbox").check();
  await confirm.getByRole("button", { name: "Submit for approval" }).click();
  await expect(panel.getByText("Memo submitted to the first approver.")).toBeVisible();
  await expect(author.page.getByTestId("live-document-status")).toHaveText(/^Read-only/, { timeout: 20_000 });
  await expect(author.editor).toHaveAttribute("contenteditable", "false");
  expect((await memoRow()).status).toBe("In Review");
  await author.context.close();

  // The first approver reads the memo (read-only) and approves it.
  const first = await openRepository(browser, "reviewer");
  const reference = (await memoRow()).reference;
  await first.page.getByRole("button", { name: `Open memo ${reference}` }).click();
  await expect(first.page.getByTestId("live-document-status")).toHaveText(/^Read-only/, { timeout: 30_000 });
  await expect(first.editor).toContainText(BODY);
  await expect(first.editor).toHaveAttribute("contenteditable", "false");
  const firstPanel = first.page.getByRole("complementary", { name: "Memo details and approval" });
  await firstPanel.getByRole("button", { name: "Approve" }).click();
  await expect(firstPanel.getByText("You approved the memo.")).toBeVisible();
  expect((await memoRow()).current_step).toBe(2);
  await first.context.close();

  // The last approver approves: the memo is published to the Repository as a PDF record.
  const last = await openRepository(browser, "manager");
  await last.page.getByRole("button", { name: `Open memo ${reference}` }).click();
  await expect(last.page.getByTestId("live-document-status")).toHaveText(/^Read-only/, { timeout: 30_000 });
  const lastPanel = last.page.getByRole("complementary", { name: "Memo details and approval" });
  await lastPanel.getByLabel(/Note to the author/).fill("Approved for circulation.");
  await lastPanel.getByRole("button", { name: "Approve" }).click();
  await expect(lastPanel.getByText(/published to the Document Repository/)).toBeVisible();
  const memo = await memoRow();
  expect(memo.status).toBe("Approved");
  const record = (await pool.query("SELECT status, document_type, record_number FROM knowledge_items WHERE id=$1", [memo.repository_document_id])).rows[0];
  expect(record.status).toBe("Published");
  expect(record.document_type).toBe("Memo");
  expect(record.record_number).toMatch(/\/MEM\//);
  await last.context.close();
});

test("someone outside the chain cannot open the memo, but reads the published internal memo in the Repository", async ({ browser }) => {
  const outsider = await openRepository(browser, "outsider");
  const memos = outsider.page.getByRole("region", { name: "Memos" });
  await memos.getByRole("tab", { name: /All my memos/ }).click();
  await expect(memos.getByText(SUBJECT)).toHaveCount(0);
  // An Internal memo, once approved, is an ordinary published Repository record.
  await expect(outsider.page.getByText(SUBJECT).first()).toBeVisible();
  await outsider.context.close();
});
