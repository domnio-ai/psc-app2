// The "New message" pop-up is for messages that arrive while you are here. Old unread messages
// wait in the Team Chat badge; they must not pop up after a sign-in or a reload as if new.
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";

const pg = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"))("pg");
let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };

test.use({ viewport: { width: 1440, height: 900 } });
test.beforeAll(() => {
  seed = JSON.parse(readFileSync(seedFile, "utf8"));
  pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV] });
});
test.afterAll(async () => { await pool?.end(); });

async function conversationWithOldUnread(body: string) {
  const id = String((await pool.query(
    "INSERT INTO message_conversations(kind, title, created_by) VALUES ('Group', $1, $2) RETURNING id",
    [`Popup test ${globalThis.crypto.randomUUID().slice(0, 6)}`, seed.users.member.id],
  )).rows[0].id);
  for (const user of [seed.users.owner.id, seed.users.member.id]) {
    await pool.query("INSERT INTO message_conversation_members(conversation_id, user_id, joined_at, last_read_at) VALUES ($1, $2, NOW() - INTERVAL '5 days', NOW() - INTERVAL '5 days')", [id, user]);
  }
  await pool.query("INSERT INTO app_messages(conversation_id, sender_id, body, created_at) VALUES ($1, $2, $3, NOW() - INTERVAL '2 days')", [id, seed.users.member.id, body]);
  return id;
}

test("an old unread message does not pop up as new after signing in", async ({ page }) => {
  const body = `Old note from two days ago ${Date.now()}`;
  await conversationWithOldUnread(body);
  await loginAs(page, seed, "owner");
  await page.goto("/");
  // The first unread check runs on load; give it time to (wrongly) show the old message.
  await page.waitForTimeout(4000);
  await expect(page.locator(".message-popup", { hasText: body })).toHaveCount(0);
});

test("a message that arrives while you are here does pop up", async ({ page }) => {
  const conversationId = await conversationWithOldUnread(`Older ${Date.now()}`);
  await loginAs(page, seed, "owner");
  await page.goto("/");
  await page.waitForTimeout(1500);
  const body = `Fresh message ${Date.now()}`;
  await pool.query("INSERT INTO app_messages(conversation_id, sender_id, body) VALUES ($1, $2, $3)", [conversationId, seed.users.member.id, body]);
  // Delivered by the realtime channel or, at the latest, the 30-second check.
  await expect(page.locator(".message-popup", { hasText: body })).toBeVisible({ timeout: 40_000 });
});
