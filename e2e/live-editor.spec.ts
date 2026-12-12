import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { randomBytes } from "node:crypto";
import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import * as Y from "yjs";
import { E2E_DATABASE_URL_ENV, loginAs, loginSession, seedFile, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport, taskReportDocumentId } from "./support/task-report";

// Backend-only packages (CommonJS, no types at the app root).
const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

const STATUS = {
  saved: "Saved",
  saving: "Saving…",
  sessionEnded: "Your session has ended. Sign in again to keep syncing; your changes are kept on this computer.",
};

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
// A task of this spec's own (the seeded task is shared with other specs).
const TASK_TITLE = `Live editor task ${globalThis.crypto.randomUUID().slice(0, 8)}`;
let taskId: string;

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  taskId = await createStartedTask(pool, seed, TASK_TITLE);
});

test.afterAll(async () => {
  await pool?.end();
});

/** The stored collaborative state of a document as XML text ('' when nothing is stored yet). */
async function storedDocument(documentId: string) {
  const row = (await pool.query("SELECT ydoc, octet_length(ydoc) AS bytes FROM document_state WHERE document_id=$1", [documentId])).rows[0];
  if (!row) return { xml: "", bytes: 0 };
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, new Uint8Array(row.ydoc));
  return { xml: ydoc.getXmlFragment("default").toString(), bytes: Number(row.bytes) };
}

/** The document as the browser's IndexedDB copy (y-indexeddb) holds it; one copy per user. */
async function offlineCopy(page: Page, documentId: string, userId = seed.users.owner.id) {
  const updates: number[][] = await page.evaluate(
    (name) =>
      new Promise<number[][]>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction("updates", "readonly").objectStore("updates").getAll();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            resolve((request.result as Uint8Array[]).map((update) => Array.from(update)));
            db.close();
          };
        };
      }),
    `app2-doc:${userId}:${documentId}`,
  );
  const ydoc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(ydoc, new Uint8Array(update));
  return ydoc.getXmlFragment("default").toString();
}

/** Records every text the status element shows from now on (statuses can change faster than a poll). */
async function recordStatuses(page: Page) {
  await page.evaluate(() => {
    const element = document.querySelector('[data-testid="live-document-status"]')!;
    const seen: string[] = [element.textContent ?? ""];
    (window as unknown as { __statuses: string[] }).__statuses = seen;
    new MutationObserver(() => seen.push(element.textContent ?? "")).observe(element, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { __statuses: string[] }).__statuses);
}

/** Opens the task's report in the Tasks workspace as the owner; waits until the editor is synced. */
async function openEditor(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAs(page, seed, "owner");
  const { editor, status } = await openTaskReport(page, TASK_TITLE, STATUS.saved);
  await expect(editor).toHaveAttribute("contenteditable", "true");
  return { editor, status };
}

async function typeAtEnd(page: Page, editor: ReturnType<Page["getByRole"]>, text: string) {
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

/** A real PNG of random pixels (incompressible), about `megabytes` MB. */
function randomPng(megabytes: number) {
  const width = 1024;
  const height = Math.ceil((megabytes * 1024 * 1024) / (width * 3));
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) randomBytes(width * 3).copy(rows, y * (width * 3 + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const assetCount = async (documentId: string) =>
  Number((await pool.query("SELECT count(*)::int AS n FROM document_assets WHERE document_id=$1", [documentId])).rows[0].n);

test.describe.serial("live document editor", () => {
  let documentId: string;

  test.beforeAll(async ({ browser }) => {
    // Opening the report the first time makes its document.
    const page = await browser.newPage();
    await openEditor(page);
    documentId = await taskReportDocumentId(pool, taskId);
    await page.close();
  });

  test("A1: typing shows Saving… then Saved, and the text reaches the database", async ({ page }) => {
    const console: string[] = [];
    page.on("console", (message) => console.push(message.text()));
    const { editor, status } = await openEditor(page);
    const statuses = await recordStatuses(page);
    await typeAtEnd(page, editor, "Findings typed live in A1");
    await expect(status).toHaveText(STATUS.saved);
    expect(await statuses()).toContain(STATUS.saving);
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain("Findings typed live in A1");
    // One copy of yjs in the bundle (resolve.dedupe): a second copy logs this and breaks sync.
    expect(console.filter((text) => text.includes("Yjs was already imported"))).toEqual([]);
  });

  test("Review Focus 1: an ended session keeps edits locally and syncs them after signing in again", async ({ page }) => {
    // Every collab socket goes through this route, so the test can drop the connection
    // (a network blip) and hold reconnections back.
    let holdBack = false;
    const sockets: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/collab/, (socket) => {
      sockets.push(socket);
      if (!holdBack) socket.connectToServer();
    });
    const { editor } = await openEditor(page);

    // The network drops, and meanwhile every token issued so far stops working (as after
    // "sign out everywhere" or a password change).
    holdBack = true;
    await sockets.at(-1)!.close();
    await pool.query("UPDATE users SET token_version=token_version+1 WHERE id=$1", [seed.users.owner.id]);
    await typeAtEnd(page, editor, " Written after the session ended");
    await expect.poll(() => offlineCopy(page, documentId)).toContain("Written after the session ended");

    // The network is back: the collab service refuses the old token. The editor says the
    // session ended (the app may sign out at once on the API's 401s); nothing reaches the server.
    holdBack = false;
    await sockets.at(-1)!.close();
    await expect(page.getByText(STATUS.sessionEnded).or(page.getByRole("button", { name: /sign in/i }))).toBeVisible();
    // Longer than the 2 s store debounce.
    await page.waitForTimeout(4_000);
    expect((await storedDocument(documentId)).xml).not.toContain("Written after the session ended");
    expect(await offlineCopy(page, documentId)).toContain("Written after the session ended");

    // Signing in again and reopening the report sends the edits kept on this computer.
    const session = await loginSession(page, seed, "owner");
    await page.evaluate((value) => localStorage.setItem("psc-app2-session", value), JSON.stringify(session));
    const reopened = await openTaskReport(page, TASK_TITLE, STATUS.saved);
    await expect(reopened.editor).toContainText("Written after the session ended");
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain("Written after the session ended");
  });

  test("A6: a pasted 3 MB PNG is stored once as an asset and the document stays small", async ({ page }) => {
    const { editor, status } = await openEditor(page);
    const before = await assetCount(documentId);
    const png = randomPng(3);
    expect(png.length).toBeGreaterThan(3 * 1024 * 1024);
    await editor.click();
    await page.keyboard.press("Control+End");
    await editor.evaluate((element, base64) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], "large.png", { type: "image/png" }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, png.toString("base64"));

    const image = editor.locator(`img[src*="/api/documents/${documentId}/assets/"]`);
    await expect(image).toHaveCount(1);
    // Displayed through the same-origin /api with the asset token, never stored with it.
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)).toBe(1024);
    await expect(status).toHaveText(STATUS.saved);
    expect(await assetCount(documentId)).toBe(before + 1);
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain(`/api/documents/${documentId}/assets/`);
    const stored = await storedDocument(documentId);
    expect(stored.bytes).toBeLessThan(50 * 1024);
    expect(stored.xml).not.toContain("access=");
    expect(stored.xml).not.toContain("data:");

    // HTML with a data: image (as copied from another document) is uploaded too, never stored inline.
    const tiny = randomPng(0.01).toString("base64");
    await editor.evaluate((element, html) => {
      const transfer = new DataTransfer();
      transfer.setData("text/html", html);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, `<p>Pasted figure</p><img src="data:image/png;base64,${tiny}">`);
    await expect(editor.locator(`img[src*="/api/documents/${documentId}/assets/"]`)).toHaveCount(2);
    await expect(editor).toContainText("Pasted figure");
    await expect(status).toHaveText(STATUS.saved);
    expect(await assetCount(documentId)).toBe(before + 2);
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain("Pasted figure");
    const after = await storedDocument(documentId);
    expect(after.bytes).toBeLessThan(50 * 1024);
    expect(after.xml).not.toContain("data:");
  });

  test("the toolbar handle: insertHTML through the schema, find/replace, commands, sections, applyDocument", async ({ page }) => {
    const { editor, status } = await openEditor(page);
    type Handle = import("../src/modules/live-document/LiveDocumentEditor").LiveDocumentEditorHandle;
    const handle = <T,>(run: (editor: Handle) => T) =>
      page.evaluate(`(${run.toString()})(window.liveDocumentEditor)`) as Promise<Awaited<T>>;

    await editor.click();
    await page.keyboard.press("Control+End");
    expect(
      await handle((h) =>
        h.insertHTML('<p>alpha beta <b>Alpha</b> gamma</p><script>window.pwned=1</script><img src="x" onerror="window.pwned=1"><a href="javascript:alert(1)">bad link</a>'),
      ),
    ).toBe(true);
    await expect(editor).toContainText("alpha beta Alpha gamma");
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
    expect(await editor.locator('a[href^="javascript"], img[src="x"], script').count()).toBe(0);

    expect(await handle((h) => h.find("alpha"))).toEqual({ found: true, index: 1, total: 2 });
    expect((await handle((h) => h.find("alpha", { matchCase: true }))).total).toBe(1);
    expect(await handle((h) => h.replaceAll("gamma", "delta"))).toBe(1);
    await handle((h) => h.find("beta"));
    // Case-sensitive, so the inserted "BETA" is not itself a match (as in the Lexical editor).
    expect(await handle((h) => h.replace("beta", "BETA", { matchCase: true }))).toEqual({ found: false, index: 0, total: 0 });
    await expect(editor).toContainText("alpha BETA Alpha delta");
    await handle((h) => h.find("delta"));
    expect(await handle((h) => h.executeCommand("bold"))).toBe(true);
    await expect(editor.locator("strong", { hasText: "delta" })).toHaveCount(1);
    expect(await handle((h) => h.executeCommand("createLink", "javascript:alert(1)"))).toBe(false);
    expect(await handle((h) => h.executeCommand("createLink", "https://example.org/report"))).toBe(true);
    await expect(editor.locator('a[href="https://example.org/report"]')).toHaveText("delta");

    const sections = await handle((h) => h.getSections());
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) expect(section.sectionId).toMatch(/^[0-9a-f-]{36}$/);

    const restored = {
      type: "doc",
      content: [
        {
          type: "reportSection",
          attrs: { sectionId: null, templateKey: null },
          content: [
            { type: "sectionTitle", content: [{ type: "text", text: "Restored" }] },
            { type: "paragraph", content: [{ type: "text", text: "Restored body" }] },
          ],
        },
      ],
    };
    expect(await page.evaluate((json) => (window as any).liveDocumentEditor.applyDocument(json, "restore"), restored)).toBe(true);
    await expect(editor).toContainText("Restored body");
    await expect(editor).not.toContainText("alpha BETA");
    const after = await handle((h) => h.getSections());
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ title: "Restored" });
    expect(after[0]!.sectionId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(status).toHaveText(STATUS.saved);
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain("Restored body");
  });

  test("an API outage while opening: the editor stays editable through the collab service and recovers", async ({ page }) => {
    let refused = 0;
    // Only the DocumentView request; the collab socket and asset requests go through.
    await page.route(`${seed.apiUrl}/documents/${documentId}`, (route) => {
      if (route.request().method() === "GET" && refused < 2) {
        refused += 1;
        return route.abort("connectionrefused");
      }
      return route.continue();
    });
    await page.setViewportSize({ width: 1600, height: 1000 });
    await loginAs(page, seed, "owner");
    const { editor, status } = await openTaskReport(page, TASK_TITLE, null);
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await typeAtEnd(page, editor, " Typed while the API was down");
    // Retries at 2 s then 4 s: the view (and its asset token) arrives without a reload.
    await expect.poll(() => refused, { timeout: 15_000 }).toBe(2);
    await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 15_000 });
    await expect(status).toHaveText(STATUS.saved);
    await expect.poll(async () => (await storedDocument(documentId)).xml, { timeout: 20_000 }).toContain("Typed while the API was down");
    // The offline copy belongs to the signed-in user only.
    const names = await page.evaluate(async () => (await indexedDB.databases()).map((database) => database.name));
    expect(names).toContain(`app2-doc:${seed.users.owner.id}:${documentId}`);
    expect(names).not.toContain(`app2-doc:${documentId}`);
  });

  // Last: it locks the document.
  test("submitting the task makes the open editor read-only within 2 s", async ({ page }) => {
    const { editor, status } = await openEditor(page);
    const started = Date.now();
    await pool.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId]);
    await expect(status).toHaveText("Read-only: submitted for review", { timeout: 2_000 });
    await expect(editor).toHaveAttribute("contenteditable", "false", { timeout: Math.max(1, 2_000 - (Date.now() - started)) });
    expect(Date.now() - started).toBeLessThanOrEqual(2_000);
  });
});
