// Step workspaces (spec 2026-12-11): records open on their current step, the Next step card says
// what to do, and "Before you move on" blocks red items and only warns about amber ones.
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DATABASE_URL_ENV, loginAs, seedFile, type Seed } from "./support/stack";
import { readFileSync } from "node:fs";

const backendRequire = createRequire(path.resolve(import.meta.dirname, "..", "backend", "package.json"));
const pg = backendRequire("pg");

let seed: Seed;
let pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>; end: () => Promise<void> };
const suffix = () => globalThis.crypto.randomUUID().slice(0, 8);

test.use({ viewport: { width: 1440, height: 900 } });

test.beforeAll(() => {
  seed = JSON.parse(readFileSync(seedFile, "utf8"));
  pool = new pg.Pool({ connectionString: process.env[E2E_DATABASE_URL_ENV] });
});
test.afterAll(async () => {
  await pool?.end();
});

/** An assignment led by the owner, with a written brief; extra members and tasks are optional. */
async function seedAssignment({ members = ["member"] as ("member" | "reviewer")[] } = {}) {
  const title = `Step assignment ${suffix()}`;
  const id = String((await pool.query(
    `INSERT INTO assignments(title, division, status, created_by, objective, scope, expected_output, due_date)
     VALUES ($1, 'Test Division', 'In Progress', $2, 'Find out what works', 'Three counties', 'Final Assignment Report', CURRENT_DATE + 30)
     RETURNING id`,
    [title, seed.users.manager.id],
  )).rows[0].id);
  await pool.query("INSERT INTO assignment_members(assignment_id, user_id, member_role) VALUES ($1, $2, 'Lead')", [id, seed.users.owner.id]);
  for (const role of members) {
    await pool.query("INSERT INTO assignment_members(assignment_id, user_id, member_role) VALUES ($1, $2, 'Contributor')", [id, seed.users[role].id]);
  }
  return { id, title };
}

async function seedTask(assignmentId: string, values: { status?: string; contribution?: string; reviewer?: boolean } = {}) {
  const title = `Step task ${suffix()}`;
  const id = String((await pool.query(
    `INSERT INTO assignment_tasks(assignment_id, title, owner_id, reviewer_id, created_by, status, contribution_status, due_date)
     VALUES ($1, $2, $3, $4, $3, $5, $6, CURRENT_DATE + 10) RETURNING id`,
    [assignmentId, title, seed.users.owner.id, values.reviewer === false ? null : seed.users.reviewer.id, values.status || "In Progress", values.contribution || "Draft"],
  )).rows[0].id);
  return { id, title };
}

const steps = (page: Page) => page.getByRole("navigation", { name: "Steps" });
const nextCard = (page: Page) => page.getByRole("region", { name: "Next step" });
const shown = (page: Page, label: string) => expect(steps(page).getByRole("button", { name: new RegExp(`^${label},`) })).toHaveAttribute("aria-current", "step");

async function openTask(page: Page, title: string, view?: RegExp) {
  await page.goto("/tasks/workspace");
  if (view) {
    // A reviewer's view opens a chooser of the tasks waiting for them.
    await page.getByRole("button", { name: view }).first().click();
    await page.getByRole("dialog").locator("article", { hasText: title }).getByRole("button", { name: "Open exact record" }).click();
  } else {
    await page.locator("article.standalone-task-row", { hasText: `TASK: ${title}` }).getByRole("button", { name: /^(Start Task|Continue Work|Review|Open)/ }).first().click();
  }
  await expect(steps(page)).toBeVisible();
}

test("sidebar opens the assignments list with three counters", async ({ page }) => {
  await loginAs(page, seed, "manager");
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: /^Assignments/ }).click();
  await expect(page).toHaveURL(/\/assignments(\/workspace)?$/);
  const counters = page.getByRole("group", { name: "Assignment counters" });
  for (const label of ["Needs me", "In progress", "Overdue"]) await expect(counters.getByRole("button", { name: new RegExp(label) })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open full workspace" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("assignments-list.png") });
});

test("My work lists only the manager's own assignments; Manage team lists the team's", async ({ page }) => {
  const teamOnly = await seedAssignment();
  await loginAs(page, seed, "manager");
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await page.getByRole("tab", { name: /^Manage team/ }).click();
  await nav.getByRole("button", { name: /^Assignments/ }).click();
  await expect(page.getByText(teamOnly.title).first()).toBeVisible();
  await page.getByRole("tab", { name: /^My work/ }).click();
  await nav.getByRole("button", { name: /^Assignments/ }).click();
  await expect(page.getByRole("group", { name: "Assignment counters" })).toBeVisible();
  await expect(page.getByText(teamOnly.title)).toHaveCount(0);
});

test("assignment opens on its current step", async ({ page }) => {
  const assignment = await seedAssignment({ members: [] });
  await loginAs(page, seed, "owner");
  await page.goto(`/assignments/${assignment.id}/overview`);
  await shown(page, "Team");
  await expect(nextCard(page)).toContainText("Add at least one member besides the lead");
  await expect(page).toHaveURL(new RegExp(`/assignments/${assignment.id}/team$`));
  await page.screenshot({ path: test.info().outputPath("assignment-team.png") });
});

test("move on is blocked by a red item, and its fix opens the task", async ({ page }) => {
  const assignment = await seedAssignment();
  const task = await seedTask(assignment.id);
  await loginAs(page, seed, "owner");
  await page.goto(`/assignments/${assignment.id}/overview`);
  await shown(page, "Tasks");
  await nextCard(page).getByRole("button", { name: "Move on to Report" }).click();
  const dialog = page.getByRole("dialog", { name: "Before you move on" });
  await expect(dialog.getByRole("heading", { name: "Must be done first" })).toBeVisible();
  await expect(dialog).toContainText(task.title);
  await expect(dialog.getByRole("button", { name: "Move on to Report" })).toBeDisabled();
  await expect(dialog).toContainText('Finish the items under "Must be done first" before moving on.');
  await page.screenshot({ path: test.info().outputPath("move-on-blocked.png") });
  await dialog.getByRole("button", { name: "Open task ›" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: task.title })).toBeVisible();
});

test("legacy assignment links open the matching step", async ({ page }) => {
  const assignment = await seedAssignment();
  await seedTask(assignment.id);
  await loginAs(page, seed, "owner");
  await page.goto(`/assignments/${assignment.id}/reports`);
  await shown(page, "Report");
  await expect(page.getByText("This step comes after Tasks, which isn't done yet.")).toBeVisible();
});

test("a step address reopens on that step after a reload or when shared", async ({ page }) => {
  const assignment = await seedAssignment();
  await seedTask(assignment.id);
  await loginAs(page, seed, "owner");
  await page.goto(`/assignments/${assignment.id}/team`);
  await shown(page, "Team");
  await page.reload();
  await shown(page, "Team");
  await expect(page).toHaveURL(new RegExp(`/assignments/${assignment.id}/team$`));
});

test("task without a reviewer stays on Work and says who sets it", async ({ page }) => {
  const assignment = await seedAssignment();
  const task = await seedTask(assignment.id, { status: "Not Started", reviewer: false });
  await loginAs(page, seed, "owner");
  await openTask(page, task.title);
  await shown(page, "Work");
  await expect(nextCard(page)).toContainText("A manager or the assignment lead sets the owner and reviewer.");
  // The owner can't set the reviewer, so they get no Fix link for it.
  await expect(nextCard(page).getByRole("button", { name: "Fix ›" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("task-work.png") });
});

test("task without a reviewer: the manager is asked to choose one, not told to wait", async ({ page }) => {
  const assignment = await seedAssignment();
  const task = await seedTask(assignment.id, { status: "Not Started", reviewer: false });
  await loginAs(page, seed, "manager");
  await page.goto("/tasks/workspace");
  await page.getByRole("button", { name: /^Team Scope/ }).click();
  await page.locator("article.standalone-task-row", { hasText: `TASK: ${task.title}` }).getByRole("button", { name: /^(Start Task|Continue Work|Review|Open)/ }).first().click();
  await shown(page, "Work");
  await expect(nextCard(page)).not.toContainText("Waiting for");
  await nextCard(page).getByRole("button", { name: "Choose a reviewer" }).click();
  await expect(page.getByLabel("Task report reviewer")).toBeFocused();
});

test("task under review: the owner waits, the reviewer decides", async ({ browser }) => {
  const assignment = await seedAssignment({ members: ["member", "reviewer"] });
  const task = await seedTask(assignment.id, { contribution: "Ready for Integration" });

  const ownerPage = await (await browser.newContext()).newPage();
  await loginAs(ownerPage, seed, "owner");
  await openTask(ownerPage, task.title);
  await shown(ownerPage, "Review");
  await expect(nextCard(ownerPage)).toContainText(/Waiting for/);
  await expect(nextCard(ownerPage).locator("button.step-primary")).toHaveCount(0);
  await ownerPage.screenshot({ path: test.info().outputPath("task-review-owner.png") });

  const reviewerPage = await (await browser.newContext()).newPage();
  await loginAs(reviewerPage, seed, "reviewer");
  await openTask(reviewerPage, task.title, /Reviews\s*Submitted reports/);
  await shown(reviewerPage, "Review");
  await expect(reviewerPage.getByRole("button", { name: /Request changes|Return for changes|Approve/ }).first()).toBeVisible();
  await reviewerPage.screenshot({ path: test.info().outputPath("task-review-reviewer.png") });
});

test("returned task goes back to Draft with the reviewer's comment", async ({ page }) => {
  const assignment = await seedAssignment();
  const task = await seedTask(assignment.id);
  const comment = `Please add the county figures ${suffix()}`;
  await pool.query(
    "INSERT INTO assignment_history(assignment_id, user_id, action, details) VALUES ($1, $2, 'TASK_REPORT_CHANGES_REQUESTED', $3)",
    [assignment.id, seed.users.reviewer.id, JSON.stringify({ taskId: task.id, comments: comment, decision: "Changes Requested" })],
  );
  await loginAs(page, seed, "owner");
  await openTask(page, task.title);
  await shown(page, "Draft");
  await expect(steps(page).getByRole("button", { name: "Draft, Returned for changes" })).toBeVisible();
  await expect(page.getByText(comment)).toBeVisible();
});

test("research: a future step can be opened and says what comes first", async ({ page }) => {
  const title = `Step research ${suffix()}`;
  const id = String((await pool.query("INSERT INTO research_projects(title, lead_id, status) VALUES ($1, $2, 'Planning') RETURNING id", [title, seed.users.owner.id])).rows[0].id);
  await loginAs(page, seed, "owner");
  await page.goto(`/research/${id}/overview`);
  await shown(page, "Brief");
  await steps(page).getByRole("button", { name: /^Report,/ }).click();
  // The note names the step just before the one opened.
  await expect(page.locator("p.step-upcoming-note")).toHaveText("This step comes after Evidence, which isn't done yet.");
  await page.screenshot({ path: test.info().outputPath("research-future-step.png") });
});

test("create assignment wizard: one step at a time, check, create, land on the new assignment", async ({ page }) => {
  const title = `Wizard assignment ${suffix()}`;
  await loginAs(page, seed, "manager");
  await page.goto("/assignments/workspace");
  await page.getByRole("button", { name: "+ New Assignment" }).click();
  await page.getByRole("button", { name: /Internal assignment/ }).click();
  const wizard = page.getByRole("dialog", { name: "Create an assignment" });
  const next = wizard.getByRole("button", { name: "Continue" });

  await expect(next).toBeDisabled();
  await expect(wizard).toContainText("Needs: a title of at least 4 characters");
  await wizard.getByRole("textbox", { name: "Title" }).fill(title);
  await wizard.getByRole("textbox", { name: "Brief" }).fill("Why this matters");
  await wizard.getByRole("textbox", { name: "Objective" }).fill("Find out what works");
  await next.click();

  await wizard.getByLabel("Assignment lead").selectOption({ label: "Test owner — Researcher" });
  await wizard.getByRole("checkbox", { name: /Test manager/ }).check();
  await next.click();

  await wizard.getByRole("textbox", { name: "Division" }).fill("Research");
  await wizard.getByLabel("Start date").fill("2026-12-14");
  await wizard.getByLabel("Due date").fill("2027-02-26");
  await next.click();

  await expect(wizard.getByRole("heading", { name: "Check your answers" })).toBeVisible();
  await expect(wizard).toContainText(title);
  await expect(wizard).toContainText("Test owner");
  await expect(wizard).toContainText("Test manager");
  await page.screenshot({ path: test.info().outputPath("assignment-wizard-check.png") });
  await wizard.getByRole("button", { name: "Create assignment" }).click();

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Created/ })).toBeVisible();
  // Tasks are optional, so a new assignment with a lead and a member is ready to report.
  await expect(steps(page).getByRole("button", { name: /^Report,/ })).toHaveAttribute("aria-current", "step");
});

const THEMES = ["Dark", "Light", "Gold Grey", "Navy Blue", "PSC Slate", "Low-Contrast Navy", "Executive Gold", "Sage Ivory", "PSC Uwazi"];

test("the header band's buttons are readable in every theme", async ({ browser }) => {
  test.setTimeout(300_000);
  const assignment = await seedAssignment();
  const task = await seedTask(assignment.id);
  const unreadable: string[] = [];
  for (const themeMode of THEMES) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((mode) => localStorage.setItem("psc-app2-theme", JSON.stringify({ themeMode: mode, accentColor: "Gold", compactLayout: false })), themeMode);
    const page = await context.newPage();
    await loginAs(page, seed, "manager");
    await page.goto("/tasks/workspace");
    await page.getByRole("button", { name: /^Team Scope/ }).click();
    await page.locator("article.standalone-task-row", { hasText: `TASK: ${task.title}` }).getByRole("button", { name: /^(Start Task|Continue Work|Review|Open)/ }).first().click();
    const options = page.locator(".step-band-actions summary", { hasText: "Options" });
    await expect(options).toBeVisible();
    // What is on screen: the most common pixel of the button's image is its background.
    const shot = (await options.screenshot({ animations: "disabled" })).toString("base64");
    const found = await options.evaluate(async (element, png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [image.width, image.height];
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const tally = new Map<string, number>();
      for (let i = 0; i < data.length; i += 4) {
        const key = `${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`;
        tally.set(key, (tally.get(key) || 0) + 1);
      }
      const fill = [...tally].sort((a, b) => b[1] - a[1])[0][0].split(",").map((v) => Number(v) * 8 + 4);
      const text = (getComputedStyle(element).color.match(/[\d.]+/g) || []).map(Number);
      const luminance = ([r, g, b]: number[]) => {
        const channel = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const [a, b] = [luminance(text), luminance(fill)];
      return { contrast: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10, text: text.slice(0, 3).join(","), fill: fill.join(",") };
    }, shot);
    if (found.contrast < 4.5) unreadable.push(`${themeMode}: ${JSON.stringify(found)}`);
    await context.close();
  }
  expect(unreadable, unreadable.join("\n")).toEqual([]);
});

test("a Fix opens its editor on top of the assignment page, where it can be seen and used", async ({ page }) => {
  const assignment = await seedAssignment({ members: [] });
  await pool.query("DELETE FROM assignment_members WHERE assignment_id=$1", [assignment.id]);
  await loginAs(page, seed, "manager");
  await page.goto(`/assignments/${assignment.id}/overview`);
  await shown(page, "Team");
  const row = nextCard(page).locator("li", { hasText: "Choose an assignment lead" });
  await row.getByRole("button", { name: /Fix/ }).click();
  const editor = page.locator(".assignment-editor").first();
  await expect(editor).toBeVisible();
  // On top: the point at the editor's centre belongs to the editor, not the page beneath it.
  const onTop = await editor.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(40, box.height / 2));
    return Boolean(hit && element.contains(hit));
  });
  expect(onTop).toBe(true);
  // And with the cursor in the field the fix is about.
  await expect(editor.locator("label.assignment-lead-control select")).toBeFocused();
});

test("a lead chosen in the editor is saved as the lead, and saving keeps an existing lead", async ({ page }) => {
  const assignment = await seedAssignment({ members: ["member"] });
  // Only contributors: the lead is missing.
  await pool.query("UPDATE assignment_members SET member_role='Contributor' WHERE assignment_id=$1", [assignment.id]);
  const roleOf = async (userId: string) => String((await pool.query("SELECT member_role FROM assignment_members WHERE assignment_id=$1 AND user_id=$2", [assignment.id, userId])).rows[0]?.member_role);
  await loginAs(page, seed, "manager");
  await page.goto(`/assignments/${assignment.id}/overview`);
  await shown(page, "Team");
  await nextCard(page).locator("li", { hasText: "Choose an assignment lead" }).getByRole("button", { name: /Fix/ }).click();
  const editor = page.locator(".assignment-editor").first();
  await editor.locator("label.assignment-lead-control select").selectOption(seed.users.owner.id);
  await editor.getByRole("button", { name: "Save the team" }).click();
  await expect(editor).toBeHidden();
  await expect.poll(() => roleOf(seed.users.owner.id)).toBe("Lead");
  await expect(nextCard(page).getByText("Choose an assignment lead")).toHaveCount(0);
  // A second save, changing nothing about the team, must not demote the lead.
  await page.getByRole("button", { name: "Edit the team" }).first().click();
  await page.locator(".assignment-editor").first().getByRole("button", { name: "Save the team" }).click();
  await expect(page.locator(".assignment-editor")).toHaveCount(0);
  expect(await roleOf(seed.users.owner.id)).toBe("Lead");
  expect(await roleOf(seed.users.member.id)).toBe("Contributor");
});

test("Edit the team opens only the team, and Edit the brief only the brief", async ({ page }) => {
  const assignment = await seedAssignment({ members: ["member"] });
  await loginAs(page, seed, "manager");
  await page.goto(`/assignments/${assignment.id}/overview`);
  await expect(steps(page)).toBeVisible();
  await steps(page).getByRole("button", { name: /^Team,/ }).click();
  await page.getByRole("region", { name: "Team" }).getByRole("button", { name: "Edit the team" }).click();
  const editor = page.locator(".assignment-editor").first();
  await expect(editor.getByRole("heading", { name: "Edit the team" })).toBeVisible();
  await expect(editor.locator("label.assignment-lead-control select")).toBeVisible();
  await expect(editor.getByLabel("Title")).toHaveCount(0);
  await expect(editor.getByLabel("Objective")).toHaveCount(0);
  // Members already on the team are marked, not offered as a box that cannot remove them.
  await expect(editor.getByText("On the team").first()).toBeVisible();
  await expect(editor.getByText("Test member")).toBeVisible();
  await editor.getByRole("checkbox", { name: /Test manager/ }).check();
  await editor.getByRole("button", { name: "Save the team" }).click();
  await expect(page.locator(".assignment-editor")).toHaveCount(0);
  const row = (await pool.query("SELECT objective, scope, due_date FROM assignments WHERE id=$1", [assignment.id])).rows[0];
  expect(row.objective).toBe("Find out what works");
  expect(row.scope).toBe("Three counties");
  expect(row.due_date).not.toBeNull();
  expect((await pool.query("SELECT member_role FROM assignment_members WHERE assignment_id=$1 AND user_id=$2", [assignment.id, seed.users.manager.id])).rows[0]?.member_role).toBe("Contributor");

  await steps(page).getByRole("button", { name: /^Brief,/ }).click();
  await page.getByRole("region", { name: "Brief" }).getByRole("button", { name: "Edit the brief" }).click();
  await expect(editor.getByRole("heading", { name: "Edit the brief" })).toBeVisible();
  await expect(editor.getByLabel("Objective")).toBeVisible();
  await expect(editor.locator("label.assignment-lead-control select")).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Save the brief" })).toBeVisible();
});
