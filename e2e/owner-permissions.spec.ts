// Owners act on their own work: the assignment lead edits the brief's text, and a document's
// creator changes its protection from the record workspace.
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";

const pg = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"))("pg");
let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
const suffix = () => globalThis.crypto.randomUUID().slice(0, 8);

test.use({ viewport: { width: 1440, height: 900 } });
test.beforeAll(() => {
  seed = JSON.parse(readFileSync(seedFile, "utf8"));
  pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV] });
});
test.afterAll(async () => { await pool?.end(); });

test("the assignment lead edits the brief's text, without the manager-only fields", async ({ page }) => {
  const id = String((await pool.query(
    `INSERT INTO assignments(title, division, status, created_by, expected_output, due_date)
     VALUES ($1, 'Test Division', 'In Progress', $2, 'Final Assignment Report', CURRENT_DATE + 30) RETURNING id`,
    [`Lead brief ${suffix()}`, seed.users.manager.id],
  )).rows[0].id);
  await pool.query("INSERT INTO assignment_members(assignment_id, user_id, member_role) VALUES ($1, $2, 'Lead')", [id, seed.users.owner.id]);
  await loginAs(page, seed, "owner");
  await page.goto(`/assignments/${id}/overview`);
  const steps = page.getByRole("navigation", { name: "Steps" });
  await expect(steps).toBeVisible();
  await steps.getByRole("button", { name: /^Brief,/ }).click();
  await page.getByRole("region", { name: "Brief" }).getByRole("button", { name: "Edit the brief" }).click();
  const editor = page.locator(".assignment-editor").first();
  await expect(editor.getByRole("heading", { name: "Edit the brief" })).toBeVisible();
  await expect(editor.getByLabel("Title")).toHaveCount(0);
  await expect(editor.getByLabel("Priority")).toHaveCount(0);
  await editor.getByLabel("Objective").fill("Find out which counties cut waiting times.");
  await editor.getByLabel("Scope").fill("Nakuru, Kisumu and Mombasa.");
  await editor.getByRole("button", { name: "Save the brief" }).click();
  await expect(page.locator(".assignment-editor")).toHaveCount(0);
  const row = (await pool.query("SELECT objective, scope, title FROM assignments WHERE id=$1", [id])).rows[0];
  expect(row.objective).toBe("Find out which counties cut waiting times.");
  expect(row.scope).toBe("Nakuru, Kisumu and Mombasa.");
  await expect(page.getByRole("region", { name: "Brief" })).toContainText("Nakuru, Kisumu and Mombasa.");
});

test("a document's creator changes its protection from the record workspace", async ({ page }) => {
  const title = `My field notes ${suffix()}`;
  const id = String((await pool.query(
    "INSERT INTO knowledge_items(title, category, created_by, status, document_type) VALUES ($1,'Research',$2,'Published','Document') RETURNING id",
    [title, seed.users.owner.id],
  )).rows[0].id);
  await loginAs(page, seed, "owner");
  await page.goto("/");
  await page.locator("button:visible, a:visible").filter({ hasText: /^\s*Document Repository\s*$/ }).first().click();
  const openFull = page.getByRole("button", { name: /Open full workspace/ });
  if (await openFull.isVisible().catch(() => false)) await openFull.click();
  await page.getByRole("button", { name: title }).first().click();
  const workspace = page.locator(".repository-record-workspace");
  await workspace.getByRole("button", { name: "Protection", exact: true }).click();
  await workspace.getByRole("button", { name: "Change protection" }).click();
  const dialog = page.locator(".repository-protection-backdrop");
  await dialog.getByRole("button", { name: /Team only/ }).click();
  await dialog.getByRole("checkbox", { name: /Download/ }).uncheck();
  await dialog.getByLabel("Reason for restriction").fill("Contains interview notes.");
  await dialog.getByRole("button", { name: "Save protection" }).click();
  await expect(dialog).toHaveCount(0);
  const policy = (await pool.query("SELECT reader_scope, allow_download FROM document_access_policies WHERE knowledge_id=$1", [id])).rows[0];
  expect(policy).toEqual({ reader_scope: "TEAM", allow_download: false });
});
