import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loginAs, seedFile, type Seed } from "./support/stack";

test("owner sees the dashboard heading", async ({ page }) => {
  const seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seed;
  await loginAs(page, seed, "owner");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Test$/ })).toBeVisible();
});
