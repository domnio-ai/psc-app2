import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport } from "./support/task-report";
const pg = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"))("pg");
test.use({ viewport: { width: 1440, height: 900 } });

// Every screen has a labelled way back, so nobody closes the app (the window's ×) to leave a screen.
test("each screen says how to go back: task page to the list, report editor to the task", async ({ page }) => {
  const seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV] });
  const title = "Back " + globalThis.crypto.randomUUID().slice(0, 6);
  await createStartedTask(pool, seed, title);
  await pool.end();
  await loginAs(page, seed, "owner");

  await openTaskReport(page, title);
  const editor = page.locator("header.doc-topbar");
  // No buttons drawn like a window's own title-bar controls.
  await expect(editor.getByRole("button", { name: /^(×|🗖|🗗)$/ })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Close section workspace" })).toHaveCount(0);
  await editor.getByRole("button", { name: "← Return to Task" }).click();
  await expect(page.getByRole("navigation", { name: "Steps" })).toBeVisible();

  await page.locator(".step-band").getByRole("button", { name: "← Back to Tasks" }).click();
  await expect(page.locator("article.standalone-task-row", { hasText: `TASK: ${title}` })).toBeVisible();
});
