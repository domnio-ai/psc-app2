// Task 12: the spec's acceptance tests (§10) not covered by the other specs: A1 (the browser
// dies), A2 (offline, tab closed), A3 (two users in one section), A3b (one user, two tabs —
// Review Focus 2), A4 (the collab service dies mid-typing) and A10 (Word and PDF export).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";
import * as Y from "yjs";
import { E2E_DATABASE_URL_ENV, loginAs, loginSession, restartCollab, seedFile, type Role, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport, taskReportDocumentId } from "./support/task-report";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");
const mammoth = backendRequire("mammoth");

const STATUS = {
  saved: "Saved",
  offline: "Offline: your changes are kept on this computer and will sync",
};
const suffix = globalThis.crypto.randomUUID().slice(0, 8);
const SECTIONS = [
  { key: `context-${suffix}`, title: "Context" },
  { key: `analysis-${suffix}`, title: "Analysis" },
];

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
let templateId: string;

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
        [`task-e2e-acceptance-${suffix}`, `Acceptance ${suffix}`, JSON.stringify(SECTIONS)],
      )
    ).rows[0].id,
  );
});

test.afterAll(async () => {
  await pool?.end();
});

/** A started task of its own whose report document exists with the Context and Analysis sections. */
async function reportTask(page: Page, name: string) {
  const title = `Acceptance ${name} ${suffix}`;
  const taskId = await createStartedTask(pool, seed, title);
  const { token } = await loginSession(page, seed, "owner");
  const response = await page.request.post(`${seed.apiUrl}/assignments/${seed.assignmentId}/tasks/${taskId}/report-document`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { templateId },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return { title, taskId, documentId: await taskReportDocumentId(pool, taskId) };
}

async function signedInContext(browser: Browser, role: Role) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await loginAs(page, seed, role);
  return { context, page };
}

/** The stored document's text (tags removed). */
async function storedText(documentId: string) {
  const row = (await pool.query("SELECT ydoc FROM document_state WHERE document_id=$1", [documentId])).rows[0];
  if (!row) return "";
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, new Uint8Array(row.ydoc));
  return ydoc.getXmlFragment("default").toString().replace(/<[^>]+>/g, "");
}

const sectionBody = (page: Page, title: string) =>
  page.locator("section[data-report-section]", { has: page.locator("h2[data-section-title]", { hasText: title }) }).locator("p").last();

/** Puts the caret at the end of the section's last paragraph. */
async function caretAtEnd(page: Page, title: string) {
  const paragraph = sectionBody(page, title);
  await paragraph.click();
  // Not the End key: in a paragraph that wraps it goes to the end of the visual line only.
  await paragraph.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  // The editor takes the DOM selection on its selectionchange event.
  await page.waitForTimeout(100);
}

/** `count` characters cycling through `alphabet` (one alphabet per writer, so each can be told apart). */
const run = (alphabet: string, count: number) => Array.from({ length: count }, (_, index) => alphabet[index % alphabet.length]).join("");
const only = (text: string, alphabet: string) => [...text].filter((character) => alphabet.includes(character)).join("");
const sorted = (text: string) => [...text].sort().join("");

/** Drops the collab connections of a context and holds new ones back until `release()`. */
async function socketSwitch(context: BrowserContext) {
  let holdBack = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket(/\/collab/, (socket) => {
    sockets.push(socket);
    if (!holdBack) socket.connectToServer();
  });
  return {
    async cut() {
      holdBack = true;
      await Promise.all(sockets.map((socket) => socket.close().catch(() => {})));
    },
    release() {
      holdBack = false;
    },
  };
}

test.describe.serial("acceptance: live task reports", () => {
  test("A1: type, wait 3 s, the browser dies: the text is on the server", async ({ browser }) => {
    const { context, page } = await signedInContext(browser, "owner");
    const report = await reportTask(page, "A1");
    await openTaskReport(page, report.title);
    await caretAtEnd(page, "Context");
    await page.keyboard.type(`Typed before the browser died ${suffix}`);
    await page.waitForTimeout(3_000);
    await context.close();
    await expect.poll(() => storedText(report.documentId), { timeout: 20_000 }).toContain(`Typed before the browser died ${suffix}`);
  });

  test("A2: offline, type, close the tab, reopen online: the text is restored and synced", async ({ browser }) => {
    const { context, page } = await signedInContext(browser, "owner");
    const report = await reportTask(page, "A2");
    const { status } = await openTaskReport(page, report.title);
    const sockets = await socketSwitch(context);
    // Reopen so the collab socket goes through the switch.
    await openTaskReport(page, report.title);

    await context.setOffline(true);
    await sockets.cut();
    await expect(status).toHaveText(STATUS.offline);
    const text = `Typed offline ${suffix}`;
    await caretAtEnd(page, "Analysis");
    await page.keyboard.type(text);
    await page.waitForTimeout(3_000);
    expect(await storedText(report.documentId)).not.toContain(text);
    await page.close();

    await context.setOffline(false);
    sockets.release();
    const reopened = await context.newPage();
    const { editor } = await openTaskReport(reopened, report.title);
    await expect(editor).toContainText(text);
    await expect.poll(() => storedText(report.documentId), { timeout: 20_000 }).toContain(text);
    await context.close();
  });

  test("A3: the owner and a manager type 500 characters each in the same section at the same moment: both are kept", async ({ browser }) => {
    const owner = await signedInContext(browser, "owner");
    const report = await reportTask(owner.page, "A3");
    const manager = await signedInContext(browser, "manager");
    await openTaskReport(owner.page, report.title);
    await openTaskReport(manager.page, report.title, "Saved", { asManager: true });
    // The manager edits (an authorised manager of the owner), not only reads.
    await expect(manager.page.getByRole("textbox", { name: /editor$/ })).toHaveAttribute("contenteditable", "true");
    for (const { page } of [owner, manager]) await caretAtEnd(page, "Context");
    const ownerText = run("0123456789", 500);
    const managerText = run("αβγδεζηθικ", 500);
    await Promise.all([owner.page.keyboard.type(ownerText, { delay: 40 }), manager.page.keyboard.type(managerText, { delay: 40 })]);

    for (const { page } of [owner, manager]) await expect(page.getByTestId("live-document-status")).toHaveText(STATUS.saved);
    // Every character of both writers is kept. Their order can differ where the two carets met:
    // text typed at the very spot of the other's caret can move it (y-prosemirror).
    const kept = (text: string, alphabet: string) => sorted(only(text, alphabet));
    await expect.poll(async () => kept(await storedText(report.documentId), "0123456789"), { timeout: 30_000 }).toBe(sorted(ownerText));
    await expect.poll(async () => kept(await storedText(report.documentId), "αβγδεζηθικ"), { timeout: 30_000 }).toBe(sorted(managerText));
    // Each sees all of the other's text.
    const shown = async (page: Page, alphabet: string) => kept((await page.getByRole("textbox", { name: /editor$/ }).textContent()) ?? "", alphabet);
    await expect.poll(() => shown(owner.page, "αβγδεζηθικ")).toBe(sorted(managerText));
    await expect.poll(() => shown(manager.page, "0123456789")).toBe(sorted(ownerText));
    await owner.context.close();
    await manager.context.close();
  });

  test("A3b (Review Focus 2): the same user in two tabs: both tabs' edits are kept", async ({ browser }) => {
    const { context, page: first } = await signedInContext(browser, "owner");
    const report = await reportTask(first, "A3b");
    const second = await context.newPage();
    await openTaskReport(first, report.title);
    await openTaskReport(second, report.title);
    await caretAtEnd(first, "Context");
    await caretAtEnd(second, "Analysis");
    const firstText = run("0123456789", 200);
    const secondText = run("αβγδεζηθικ", 200);
    await Promise.all([first.keyboard.type(firstText), second.keyboard.type(secondText)]);
    // One more round after both have seen each other: neither tab overwrites the other.
    await caretAtEnd(first, "Analysis");
    await first.keyboard.type("Ω");
    await caretAtEnd(second, "Context");
    await second.keyboard.type("Ψ");

    for (const page of [first, second]) await expect(page.getByTestId("live-document-status")).toHaveText(STATUS.saved);
    await expect.poll(async () => only(await storedText(report.documentId), "0123456789Ψ"), { timeout: 30_000 }).toBe(`${firstText}Ψ`);
    await expect.poll(async () => only(await storedText(report.documentId), "αβγδεζηθικΩ"), { timeout: 30_000 }).toBe(`${secondText}Ω`);
    for (const page of [first, second]) {
      // Typed characters only: the other tab's caret label is drawn inside the paragraph.
      await expect.poll(async () => only((await sectionBody(page, "Context").textContent()) ?? "", "0123456789Ψ")).toBe(`${firstText}Ψ`);
      await expect.poll(async () => only((await sectionBody(page, "Analysis").textContent()) ?? "", "αβγδεζηθικΩ")).toBe(`${secondText}Ω`);
    }
    await context.close();
  });

  test("A4: the collab service dies mid-typing: Offline, then Saved, and no character is lost", async ({ browser }) => {
    const { context, page } = await signedInContext(browser, "owner");
    const report = await reportTask(page, "A4");
    const { status } = await openTaskReport(page, report.title);
    await caretAtEnd(page, "Context");
    const before = `Before the crash ${suffix} `;
    const during = `typed while the service was down ${suffix} `;
    const after = `and after it came back ${suffix}`;
    // Within the 2 s store debounce: the service has not stored this when it dies.
    await page.keyboard.type(before);
    await restartCollab({
      whileDown: async () => {
        await expect(status).toHaveText(STATUS.offline);
        await page.keyboard.type(during);
      },
    });
    await expect(status).toHaveText(STATUS.saved, { timeout: 60_000 });
    await page.keyboard.type(after);
    await expect(status).toHaveText(STATUS.saved);
    await expect.poll(() => storedText(report.documentId), { timeout: 20_000 }).toContain(`${before}${during}${after}`);
    await context.close();
  });

  test("A10: after editing, the Word and PDF exports hold the document's section headings and text", async ({ browser }) => {
    const { context, page } = await signedInContext(browser, "owner");
    const report = await reportTask(page, "A10");
    const { status } = await openTaskReport(page, report.title);
    const contextText = `Exported context ${suffix}`;
    const analysisText = `Exported analysis ${suffix}`;
    await caretAtEnd(page, "Context");
    await page.keyboard.type(contextText);
    await caretAtEnd(page, "Analysis");
    await page.keyboard.type(analysisText);
    await expect(status).toHaveText(STATUS.saved);

    // Export is in the menu bar's File menu.
    const download = async (name: string) => {
      await page.getByRole("navigation", { name: "Menu" }).getByRole("button", { name: "File", exact: true }).click();
      const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name, exact: true }).click()]);
      return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) };
    };
    const word = await download("Download as Word (.docx)");
    expect(word.name).toMatch(/\.docx$/);
    const wordText = String((await mammoth.extractRawText({ buffer: word.bytes })).value).replace(/\s+/g, " ");
    expect(wordText).toContain(`Context ${contextText} Analysis ${analysisText}`);

    const pdf = await download("Download as PDF");
    expect(pdf.name).toMatch(/\.pdf$/);
    const pdfText = await pdfPlainText(pdf.bytes);
    expect(pdfText).toMatch(new RegExp(`Context\\s*${contextText}\\s*Analysis\\s*${analysisText}`));
    await context.close();
  });

  test("The editor frame: one toolbar row, the people on the report with who is online and where, and a steady save status", async ({ browser }) => {
    const owner = await signedInContext(browser, "owner");
    const report = await reportTask(owner.page, "Frame");
    const { status } = await openTaskReport(owner.page, report.title);
    const page = owner.page;
    // No ribbon tabs: the formatting tools are one toolbar row, under a menu bar like Google Docs.
    const toolbar = page.getByRole("navigation", { name: "Formatting" });
    await expect(toolbar).toBeVisible();
    for (const tab of ["Home", "Insert", "Layout", "References", "Review", "View", "Templates"]) {
      await expect(toolbar.getByRole("button", { name: tab, exact: true })).toHaveCount(0);
    }
    const menuBar = page.getByRole("navigation", { name: "Menu" });
    for (const menu of ["File", "Edit", "View", "Insert", "Format", "Tools"]) {
      await expect(menuBar.getByRole("button", { name: menu, exact: true })).toHaveCount(1);
    }
    // The template is chosen in the outline, under Template and structure (folded once a template is set).
    const outline = page.getByRole("complementary", { name: "Task report outline" });
    await outline.getByText("Template and structure").click();
    await expect(outline.getByRole("combobox", { name: "Document template" })).toBeVisible();

    // Typing shows Saving… once, then Saved once it stops: not a flip on every key.
    await caretAtEnd(page, "Context");
    await status.evaluate((element) => {
      const seen: string[] = [];
      (window as unknown as { statusesSeen: string[] }).statusesSeen = seen;
      new MutationObserver(() => {
        if (seen[seen.length - 1] !== element.textContent) seen.push(element.textContent ?? "");
      }).observe(element, { childList: true, characterData: true, subtree: true });
    });
    await page.keyboard.type("A steady status while typing.", { delay: 60 });
    await expect(status).toHaveText(STATUS.saved);
    const seen = await page.evaluate(() => (window as unknown as { statusesSeen: string[] }).statusesSeen);
    expect(seen.filter((text) => text === "Saving…").length).toBeLessThanOrEqual(2);

    // The manager opens the report: the owner sees them online, in the section they are in.
    const manager = await signedInContext(browser, "manager");
    await openTaskReport(manager.page, report.title, "Saved", { asManager: true });
    await caretAtEnd(manager.page, "Analysis");
    const managerName = String((await pool.query("SELECT name FROM users WHERE id=$1", [seed.users.manager.id])).rows[0].name);
    await expect(page.getByRole("button", { name: "2 online" })).toBeVisible();
    await page.getByRole("button", { name: "2 online" }).click();
    const people = page.getByRole("dialog", { name: "People on this report" });
    await expect(people.locator("li", { hasText: managerName })).toContainText("online · in Analysis");
    await expect(page.getByRole("complementary", { name: "Task report outline" }).getByLabel(`${managerName} is here`)).toBeVisible();

    // The manager leaves: they go offline (or drop off the list) for the owner.
    await manager.context.close();
    await expect(page.getByRole("button", { name: "1 online" })).toBeVisible({ timeout: 45_000 });
    await owner.context.close();
  });
});

/** The text of every page of a PDF, with whitespace squashed. */
async function pdfPlainText(bytes: Buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  const parts: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    parts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return parts.join(" ").replace(/\s+/g, " ");
}
