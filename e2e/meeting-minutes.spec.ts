// Meeting minutes open in the same live A4 editor as reports: the organiser and the secretary edit
// them at once, and the minutes reviewer reads them without being able to edit.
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
const MEETING_TITLE = `Registry committee ${SUFFIX}`;
let meetingId: string;

test.beforeAll(async () => {
  seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const url = process.env[E2E_DATABASE_URL_ENV];
  if (!url) throw new Error("The e2e stack did not provide its database.");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  meetingId = String(
    (
      await pool.query(
        `INSERT INTO meetings(title, start_at, created_by, chair_id, secretary_id, reviewer_id)
         VALUES ($1, NOW(), $2, $2, $3, $4) RETURNING id`,
        [MEETING_TITLE, seed.users.owner.id, seed.users.member.id, seed.users.reviewer.id],
      )
    ).rows[0].id,
  );
  await pool.query(
    `INSERT INTO meeting_minutes(meeting_id, version_no, status, content, reviewer_id, created_by)
     VALUES ($1, 1, 'Draft', $2, $3, $4)`,
    [
      meetingId,
      `# ${MEETING_TITLE}\n\nVenue: Board room\n\n## Attendance\n- Test owner — Present\n\n## Discussion record\nStored discussion written before the live editor.\n\n## Decisions\n1. Adopt the queue system.`,
      seed.users.reviewer.id,
      seed.users.owner.id,
    ],
  );
});

test.afterAll(async () => {
  await pool?.end();
});

/** Signs in as `role`, opens the meeting's Minutes tab from a notification and opens the minutes. */
async function openMinutes(browser: Browser, role: Role, status: "Saved" | "Read-only" = "Saved") {
  await pool.query(
    `INSERT INTO notifications(user_id, title, body, entity_type, entity_id, target_tab) VALUES ($1, $2, 'Open the minutes', 'meeting', $3, 'Minutes')`,
    [seed.users[role].id, `Minutes ${SUFFIX} for ${role}`, meetingId],
  );
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page: Page = await context.newPage();
  await loginAs(page, seed, role);
  await page.goto("/notifications");
  await page.getByRole("button", { name: new RegExp(`Minutes ${SUFFIX} for ${role}`) }).click();
  await page.locator('aside[aria-label="Notification preview"] button.primary').click();
  await expect(page.getByRole("button", { name: "Open minutes", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Open minutes", exact: true }).click();
  await expect(page.getByTestId("live-document-status")).toHaveText(status, { timeout: 30_000 });
  return { context, page, editor: page.getByRole("textbox", { name: /editor$/ }) };
}

test("minutes open in the live editor and the organiser and the secretary edit them at once", async ({ browser }) => {
  test.setTimeout(180_000);
  const organiser = await openMinutes(browser, "owner");
  await expect(organiser.editor).toContainText("Stored discussion written before the live editor.");
  await expect(organiser.editor).toContainText("Adopt the queue system.");
  await expect(organiser.editor).toHaveAttribute("contenteditable", "true");
  await expect(organiser.page.getByRole("navigation", { name: "Menu" })).toBeVisible();

  const secretary = await openMinutes(browser, "member");
  await secretary.editor.getByText("Stored discussion written before the live editor.").click();
  await secretary.page.keyboard.press("End");
  await secretary.page.keyboard.insertText(" Added by the secretary.");
  await expect(organiser.editor).toContainText("Added by the secretary.", { timeout: 20_000 });
  await expect(secretary.page.getByTestId("live-document-status")).toHaveText("Saved", { timeout: 20_000 });

  // The collab server stores the document a moment after the last edit.
  await expect
    .poll(
      async () =>
        String(
          (
            await pool.query(
              "SELECT s.content_text FROM document_state s JOIN documents d ON d.id=s.document_id WHERE d.kind='meeting_minutes' AND d.entity_id=$1",
              [meetingId],
            )
          ).rows[0]?.content_text,
        ),
      { timeout: 30_000 },
    )
    .toContain("Added by the secretary.");
  await secretary.context.close();
  await organiser.context.close();
});

test("the minutes reviewer reads the minutes but cannot edit them", async ({ browser }) => {
  test.setTimeout(120_000);
  const reviewer = await openMinutes(browser, "reviewer", "Read-only");
  await expect(reviewer.editor).toContainText("Stored discussion written before the live editor.");
  await expect(reviewer.editor).toHaveAttribute("contenteditable", "false");
  await reviewer.context.close();
});
