// A5 (template change with a "Not placed" section and undo) and version history, in a task
// report opened from the Tasks workspace.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, loginSession, seedFile, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport, taskReportDocumentId } from "./support/task-report";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
type SectionText = { title: string; text: string };

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
let documentId: string;
let taskId: string;
const suffix = globalThis.crypto.randomUUID().slice(0, 8);
const TASK_TITLE = `Template change task ${suffix}`;
const TEMPLATE_A = { name: `Template A ${suffix}`, sections: [
  { key: `a-background-${suffix}`, title: "Background" },
  { key: `a-findings-${suffix}`, title: "Findings" },
  { key: `a-annex-${suffix}`, title: "Annex" },
] };
const TEMPLATE_B = { name: `Template B ${suffix}`, sections: [
  { key: `b-background-${suffix}`, title: "Background" },
  { key: `b-findings-${suffix}`, title: "Findings and analysis" },
  { key: `b-recommendations-${suffix}`, title: "Recommendations" },
] };
let templateA: string;
let templateB: string;

const ORIGINAL: SectionText[] = [
  { title: "Background", text: "alpha background words" },
  { title: "Findings", text: "beta findings text" },
  { title: "Annex", text: "gamma annex text" },
];

const textOf = (node: Json): string => (node.text ?? "") + (node.content ?? []).map(textOf).join(" ");
const squash = (value: string) => value.replace(/\s+/g, " ").trim();
/** Each section's title and body text, as the editor holds them. */
const sectionsOf = (json: Json): SectionText[] =>
  (json.content ?? [])
    .filter((node) => node.type === "reportSection")
    .map((node) => {
      const [title, ...body] = node.content ?? [];
      return { title: squash(textOf(title ?? {})), text: squash(body.map(textOf).join(" ")) };
    });

const editorDocument = (page: Page) => page.evaluate(() => (window as any).liveDocumentEditor.getDocument()) as Promise<Json>;
const editorSections = async (page: Page) => sectionsOf(await editorDocument(page));
const documentTemplate = async () => (await pool.query("SELECT template_id FROM documents WHERE id=$1", [documentId])).rows[0].template_id;

async function insertTemplate(template: typeof TEMPLATE_A) {
  return String(
    (
      await pool.query(
        `INSERT INTO document_templates(template_key, name, context, sections, governance_status, active)
         VALUES ($1, $2, 'Assignment', $3, 'Approved', TRUE) RETURNING id`,
        [`task-e2e-${template.name.toLowerCase().replace(/\W+/g, "-")}`, template.name, JSON.stringify(template.sections)],
      )
    ).rows[0].id,
  );
}

/** Opens the task's report as the owner in a new browser context; waits until the editor is synced. */
async function openAs(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await loginAs(page, seed, "owner");
  const { editor } = await openTaskReport(page, TASK_TITLE);
  return { page, editor, close: () => context.close() };
}

test.beforeAll(async ({ browser }) => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  templateA = await insertTemplate(TEMPLATE_A);
  templateB = await insertTemplate(TEMPLATE_B);
  taskId = await createStartedTask(pool, seed, TASK_TITLE);
  // Opening the report the first time makes its document.
  const { close } = await openAs(browser);
  await close();
  documentId = await taskReportDocumentId(pool, taskId);
  await pool.query("UPDATE documents SET template_id=$2 WHERE id=$1", [documentId, templateA]);
});

test.afterAll(async () => {
  await pool?.end();
});

test.describe.serial("template change and version history", () => {
  test.beforeAll(async ({ browser }) => {
    // Text in every section of template A.
    const { page, close } = await openAs(browser);
    const json = {
      type: "doc",
      content: ORIGINAL.map(({ title, text }, index) => ({
        type: "reportSection",
        attrs: { sectionId: null, templateKey: TEMPLATE_A.sections[index]!.key },
        content: [
          { type: "sectionTitle", content: [{ type: "text", text: title }] },
          { type: "paragraph", content: [{ type: "text", text }] },
        ],
      })),
    };
    expect(await page.evaluate((value) => (window as any).liveDocumentEditor.applyDocument(value, "restore"), json)).toBe(true);
    await expect(page.getByTestId("live-document-status")).toHaveText("Saved");
    await close();
  });

  test("A5: change template with a preview, nothing lost, Not placed, live in a second browser, Undo restores", async ({ browser }) => {
    const owner = await openAs(browser);
    const second = await openAs(browser);
    const { page } = owner;
    expect(await editorSections(page)).toEqual(ORIGINAL);

    // Choosing a template at the top of the outline opens the change preview.
    // With a template set, Template and structure is folded away at the bottom of the outline.
    await page.getByText("Template and structure").click();
    await page.getByRole("combobox", { name: "Document template" }).selectOption(templateB);
    const dialog = page.getByRole("dialog", { name: "Change template" });
    await expect(dialog.getByLabel("New template")).toHaveValue(templateB);

    // One row per current section, preset by the proposed mapping, with its word count.
    const rows = dialog.getByRole("row").filter({ has: page.getByRole("combobox") });
    await expect(rows).toHaveCount(3);
    const place = (title: string) => dialog.getByLabel(`Place “${title}” in`);
    await expect(place("Background")).toHaveValue(TEMPLATE_B.sections[0]!.key);
    await expect(place("Findings")).toHaveValue("");
    await expect(place("Annex")).toHaveValue("");
    await expect(rows.nth(0)).toContainText("3 words");
    await expect(rows.nth(2)).toContainText("3 words");
    await expect(place("Annex").locator("option:checked")).toHaveText("Not placed");

    await place("Findings").selectOption(TEMPLATE_B.sections[1]!.key);
    await dialog.getByRole("button", { name: "Change template" }).click();
    const changedAt = Date.now();
    await expect(dialog).toHaveCount(0);
    const notice = page.getByRole("status").filter({ hasText: "Template changed." });
    await expect(notice).toBeVisible();

    const expected = [
      { title: "Background", text: "alpha background words" },
      { title: "Findings and analysis", text: "Findings beta findings text" },
      { title: "Recommendations", text: "" },
      { title: "Not placed", text: "Annex gamma annex text" },
    ];
    expect(await editorSections(page)).toEqual(expected);
    const allText = (await editorSections(page)).map((section) => `${section.title} ${section.text}`).join(" ");
    for (const word of ORIGINAL.flatMap((section) => `${section.title} ${section.text}`.split(" "))) expect(allText).toContain(word);
    // The second browser shows the new structure within 2 s.
    await expect.poll(() => editorSections(second.page), { timeout: Math.max(1, 2_000 - (Date.now() - changedAt)), intervals: [50] }).toEqual(expected);
    expect(await documentTemplate()).toBe(templateB);

    await notice.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => editorSections(page)).toEqual(ORIGINAL);
    await expect.poll(() => editorSections(second.page)).toEqual(ORIGINAL);
    await expect.poll(documentTemplate).toBe(templateA);
    await expect(page.getByTestId("live-document-status")).toHaveText("Saved");

    await owner.close();
    await second.close();
  });

  test("version history: save, edit, restore in both browsers; a member cannot restore", async ({ browser }) => {
    const owner = await openAs(browser);
    const second = await openAs(browser);
    const { page, editor } = owner;
    await page.getByRole("button", { name: "Versions", exact: true }).click();
    const history = page.getByRole("region", { name: "Version history" });

    await history.getByRole("button", { name: "Save a version" }).click();
    const saved = history.getByRole("button", { name: /^Version \d+ · Saved version/ }).first();
    await expect(saved).toBeVisible();
    await expect(saved).toContainText("Test owner");

    await editor.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" extra words after saving");
    await expect(page.getByTestId("live-document-status")).toHaveText("Saved");
    await expect(second.editor).toContainText("extra words after saving");

    await saved.click();
    const preview = history.getByRole("region", { name: /^Version \d+ preview$/ });
    await expect(preview).toContainText("gamma annex text");
    await expect(preview).not.toContainText("extra words after saving");
    await history.getByRole("button", { name: /^Restore version \d+$/ }).click();
    await history.getByRole("button", { name: /^Yes, restore version \d+$/ }).click();

    await expect(editor).not.toContainText("extra words after saving");
    await expect(second.editor).not.toContainText("extra words after saving");
    expect(await editorSections(page)).toEqual(ORIGINAL);
    // The text it replaced is kept as a version.
    // (Newest first; A5's Undo made an earlier one.)
    await expect(history.getByRole("listitem").first()).toContainText(/^Version \d+ · Before a restore · Test owner/);
    await expect(page.getByTestId("live-document-status")).toHaveText("Saved");

    // An assignment member reads the versions but cannot restore or save one.
    const { token } = await loginSession(page, seed, "member");
    const headers = { Authorization: `Bearer ${token}` };
    const versions = await page.request.get(`${seed.apiUrl}/documents/${documentId}/snapshots`, { headers });
    expect(versions.ok()).toBeTruthy();
    const snapshots: Array<{ id: string }> = await versions.json();
    expect(snapshots.length).toBeGreaterThan(0);
    const restore = await page.request.post(`${seed.apiUrl}/documents/${documentId}/snapshots/${snapshots[0]!.id}/restore`, { headers, data: {} });
    expect(restore.status()).toBe(403);
    const save = await page.request.post(`${seed.apiUrl}/documents/${documentId}/snapshots`, { headers, data: { reason: "manual" } });
    expect(save.status()).toBe(403);

    await owner.close();
    await second.close();
  });
  for (const who of ["owner", "manager"] as const) {
    test(`after a template change, text the ${who} types is in the ${who}'s preview`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
      const page = await context.newPage();
      await loginAs(page, seed, who);
      await openTaskReport(page, TASK_TITLE, "Saved", { asManager: who === "manager" });
      const target = (await documentTemplate()) === templateB ? templateA : templateB;
      await page.getByText("Template and structure").click();
      await page.getByRole("combobox", { name: "Document template" }).selectOption(target);
      const dialog = page.getByRole("dialog", { name: "Change template" });
      await dialog.getByRole("button", { name: "Change template" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "Template changed." })).toBeVisible();

      // Type the way a person does: click into the first section and type.
      const words = `typed by the ${who} ${suffix}`;
      await page.locator("section[data-report-section] p").first().click();
      await page.keyboard.type(words);
      await expect(page.getByTestId("live-document-status")).toHaveText("Saved");

      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const preview = page.frameLocator('iframe[title="Task contribution report preview"]').locator("body");
      await expect(preview).toContainText(words);
      await context.close();
    });
  }
});
