// Opening a task report the way users do: Tasks workspace → the task → Start/Continue Task Report.
import { expect, type Page } from "@playwright/test";
import type { Seed } from "./stack";

type Pool = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** A task of the seeded assignment, owned by the seeded owner and already started; returns its id. */
export async function createStartedTask(pool: Pool, seed: Seed, title: string) {
  return String(
    (
      await pool.query(
        `INSERT INTO assignment_tasks(assignment_id, title, owner_id, reviewer_id, created_by, status, start_date, contribution_status)
         VALUES ($1, $2, $3, $4, $3, 'In Progress', CURRENT_DATE, 'Draft') RETURNING id`,
        [seed.assignmentId, title, seed.users.owner.id, seed.users.reviewer.id],
      )
    ).rows[0].id,
  );
}

/** On a signed-in page: opens the task's report from the Tasks workspace and returns the editor
 *  (once its status reads `expectedStatus`; null: without waiting). The owner opens it from their
 *  task list (Continue Work); a manager from the command centre's permitted team tasks. */
export async function openTaskReport(
  page: Page,
  taskTitle: string,
  expectedStatus: string | null = "Saved",
  { asManager = false }: { asManager?: boolean } = {},
) {
  await page.goto("/tasks/workspace");
  if (asManager) {
    await page.getByRole("button", { name: "Open permitted team tasks" }).click();
    await page
      .getByRole("dialog", { name: "Permitted tasks" })
      .locator("article", { hasText: taskTitle })
      .getByRole("button", { name: "Open exact record" })
      .click();
  } else {
    await page.locator("article.standalone-task-row", { hasText: `TASK: ${taskTitle}` }).getByRole("button", { name: "Continue Work" }).click();
  }
  // The task opens on its step page; the report lives on the Draft step.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /^Draft,/ }).click();
  await page.getByRole("button", { name: /^(Start|Continue) Task Report$/ }).first().click();
  const status = page.getByTestId("live-document-status");
  if (expectedStatus !== null) await expect(status).toHaveText(expectedStatus);
  return { editor: page.getByRole("textbox", { name: /editor$/ }), status };
}

/** The live report document of a task (made when its report was first opened). */
export async function taskReportDocumentId(pool: Pool, taskId: string) {
  return String((await pool.query("SELECT id FROM documents WHERE kind='task_report' AND entity_id=$1", [taskId])).rows[0].id);
}
