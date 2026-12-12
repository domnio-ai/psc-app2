import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { loginAs, seedFile, type Seed } from "./support/stack";

const seed = () => JSON.parse(readFileSync(seedFile, "utf8")) as Seed;

const TILES = ["On track", "Overdue", "Awaiting review", /^Completed /];
const CHARTS = ["Delivery over time", "Where work is now", "Deadlines coming up", "Team workload"];

async function openReports(page: Page) {
  await loginAs(page, seed(), "manager");
  await page.goto("/reports");
  await expect(page.getByRole("heading", { level: 1, name: "Reports & Analytics" })).toBeVisible();
}

test("the Overview shows four tiles, four charts and the decision list", async ({ page }) => {
  await openReports(page);
  const tiles = page.getByRole("region", { name: "Headline figures" });
  for (const name of TILES) await expect(tiles.getByRole("button", { name })).toBeVisible();
  for (const name of CHARTS) await expect(page.getByRole("heading", { level: 3, name })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Needs your decision" })).toBeVisible();

  // The seeded assignment is in progress with no due date: the stage donut has data, the deadlines chart does not.
  const stages = page.getByRole("article", { name: "Where work is now" });
  await expect(stages.getByRole("button", { name: /In progress\s*1/ })).toBeVisible();
  await expect(page.getByRole("article", { name: "Deadlines coming up" }).getByText("Not enough data yet")).toBeVisible();

  // Five tabs, no more.
  await expect(page.getByRole("tablist", { name: "Reports sections" }).getByRole("tab")).toHaveText([
    "Overview", "Research", "Team", "Work plan & recommendations", "Reports & exports",
  ]);

  // A tile opens its list.
  await tiles.getByRole("button", { name: "On track" }).click();
  await expect(page.getByRole("complementary", { name: "Underlying report evidence" })).toContainText("Test assignment");
});

test("with no data every chart says so in grey, and nothing shows a red 0%", async ({ page }) => {
  await page.route("**/api/report-intelligence*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const zero = (rows: { label: string }[]) => rows.map((row) => ({ ...row, value: 0, created: 0, completed: 0, overdue: 0 }));
    body.overview.kpis = Object.fromEntries(Object.keys(body.overview.kpis).map((key) => [key, 0]));
    body.overview.completionTrend = zero(body.overview.completionTrend);
    body.overview.indicatorBasis = Object.fromEntries(Object.keys(body.overview.indicatorBasis).map((key) => [key, { numerator: 0, denominator: 0 }]));
    body.overview.lifecycle = zero(body.overview.lifecycle);
    body.overview.deadlineRisk = [];
    body.overview.records = [];
    body.attention = [];
    body.people = [];
    await route.fulfill({ response, json: body });
  });
  await openReports(page);
  for (const name of CHARTS) {
    await expect(page.getByRole("article", { name }).getByText("Not enough data yet")).toBeVisible();
  }
  await expect(page.getByText("Nothing is overdue or due this week.")).toBeVisible();
  await expect(page.getByText("Needs attention")).toHaveCount(0);

  await page.getByRole("button", { name: /Deeper analysis/ }).click();
  await expect(page.getByRole("region", { name: "Rates" }).getByText("Not enough data yet")).toHaveCount(4);
  await expect(page.getByRole("region", { name: "Rates" }).getByText("0%")).toHaveCount(0);
});
