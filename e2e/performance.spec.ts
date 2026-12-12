import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";
import { createStartedTask, openTaskReport } from "./support/task-report";
const pg = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"))("pg");
test.use({ viewport: { width: 1440, height: 900 } });

// A blurred layer is re-blurred on every repaint, and an endless animation repaints many times a
// second: together they took the report editor and reader to 5-8 frames a second (measured
// 2026-12-11). Nothing on screen may blur what lies behind it or animate forever while idle.
const repaintCosts = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className?.toString() || "").trim().split(/\s+/).slice(0, 2).join(".")}`;
    for (const el of Array.from(document.querySelectorAll("*"))) {
      const style = getComputedStyle(el);
      if (style.backdropFilter && style.backdropFilter !== "none") found.push(`blur behind ${name(el)}: ${style.backdropFilter}`);
      if (style.animationName !== "none" && style.animationIterationCount === "infinite" && style.animationPlayState === "running") found.push(`endless animation ${style.animationName} on ${name(el)}`);
    }
    return found;
  });

test("no screen blurs what is behind it or animates forever while idle", async ({ page }) => {
  const seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  const pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV] });
  const title = "Repaint " + globalThis.crypto.randomUUID().slice(0, 6);
  await createStartedTask(pool, seed, title);
  await loginAs(page, seed, "owner");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);
  const found = (await repaintCosts(page)).map((item) => `dashboard: ${item}`);
  await openTaskReport(page, title);
  await page.waitForTimeout(800);
  found.push(...(await repaintCosts(page)).map((item) => `report editor: ${item}`));
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator('iframe[title="Task contribution report preview"]')).toBeVisible();
  await page.waitForTimeout(800);
  found.push(...(await repaintCosts(page)).map((item) => `reader: ${item}`));
  await pool.end();
  expect(found, found.join("\n")).toEqual([]);
});
