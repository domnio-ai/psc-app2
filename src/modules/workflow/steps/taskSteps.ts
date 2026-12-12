import type { ApiAssignmentTask } from "../../../api";
import { taskGovernedStageIndex } from "../governedWorkflowModel.ts";
import { deriveStepFlow } from "./engine.ts";
import type { StepCheck, StepDefinition, StepFlow } from "./types.ts";

export type TaskStepKey = "work" | "draft" | "review" | "finalise" | "complete";

export type TaskFacts = {
  ownerId: string | null;
  ownerName: string;
  reviewerId: string | null;
  reviewerName: string;
  purpose: string;
  expectedOutput: string;
  dueDate: string | null;
  /** A live task report exists, or older structured report text was written. */
  reportStarted: boolean;
  /** null when unknown (list rows): the check is left out. */
  supportingDocCount: number | null;
  taskStatus: string;
  contributionStatus: string;
  /** The latest review returned the report for changes. */
  returned: boolean;
};

const filled = (value: string | null | undefined) => Boolean(value && value.trim());
const check = (id: string, level: StepCheck["level"], ok: boolean, label: string, action: string, step?: TaskStepKey): StepCheck => ({
  id, level, ok, label, fix: { action, step, label },
});
const stage = (f: TaskFacts) => taskGovernedStageIndex(f.taskStatus, f.contributionStatus);
const name = (value: string, fallback: string) => value || fallback;

export const taskStepDefs: StepDefinition<TaskStepKey, TaskFacts>[] = [
  {
    key: "work",
    label: "Work",
    unlockHint: "Start here",
    checks: (f) => [
      check("owner", "block", Boolean(f.ownerId), "Choose who owns this task", "choose-owner", "work"),
      check("reviewer", "block", Boolean(f.reviewerId), "Choose a reviewer", "choose-reviewer", "work"),
      // The work begins when the owner starts the task; until then this step is not done.
      check("started", "block", f.taskStatus !== "Not Started", "Start the task", "start-task", "work"),
      check("purpose", "warn", filled(f.purpose), "Say what the task is for", "edit-purpose", "work"),
      check("expected-output", "warn", filled(f.expectedOutput), "Say what the task should produce", "edit-output", "work"),
      check("due-date", "warn", Boolean(f.dueDate), "Set a due date", "edit-due-date", "work"),
    ],
    actors: (f) => (f.ownerId ? [f.ownerId] : []),
    waitingLabel: (f) => `Waiting for ${name(f.ownerName, "the task owner")} to start the work`,
  },
  {
    key: "draft",
    label: "Draft",
    unlockHint: "After the work is set up",
    checks: (f) => [
      check("report-started", "block", f.reportStarted, "Start the task report", "open-report", "draft"),
      ...(f.supportingDocCount === null
        ? []
        : [check("supporting-docs", "warn", f.supportingDocCount > 0, "Attach the supporting documents", "attach-document", "draft")]),
    ],
    statusDone: (f) => stage(f) >= 2,
    actors: (f) => (f.ownerId ? [f.ownerId] : []),
    waitingLabel: (f) => `Waiting for ${name(f.ownerName, "the task owner")} to finish the draft`,
  },
  {
    key: "review",
    label: "Review",
    unlockHint: "After you submit",
    checks: () => [],
    statusDone: (f) => stage(f) >= 3,
    actors: (f) => (f.reviewerId ? [f.reviewerId] : []),
    waitingLabel: (f) => `Waiting for ${name(f.reviewerName, "the reviewer")} to review`,
  },
  {
    key: "finalise",
    label: "Finalise",
    unlockHint: "After approval",
    checks: () => [],
    statusDone: (f) => stage(f) >= 4,
    actors: (f) => (f.reviewerId ? [f.reviewerId] : []),
    waitingLabel: (f) => `Waiting for ${name(f.reviewerName, "the reviewer")} to finalise the report`,
  },
  {
    key: "complete",
    label: "Complete",
    unlockHint: "After finalising",
    checks: () => [],
    statusDone: (f) => stage(f) >= 4,
    actors: () => [],
    waitingLabel: () => "",
  },
];

const statusStepFor = (index: number): TaskStepKey | null =>
  index >= 4 ? "complete" : index === 3 ? "finalise" : index === 2 ? "review" : null;

export function taskFlow(f: TaskFacts): StepFlow<TaskStepKey> {
  return deriveStepFlow(taskStepDefs, f, {
    // Index 1 is only "Draft", every task's default contribution status, so it implies nothing.
    statusStep: statusStepFor(stage(f)),
    // The last review asked for changes, but once it is resubmitted (stage 2+) it is under review again.
    returned: f.returned && stage(f) < 2 ? "draft" : null,
    blocked: f.taskStatus === "Blocked" ? "draft" : null,
  });
}

const contributionText = (task: ApiAssignmentTask) =>
  [task.contribution_summary, task.contribution_findings, task.contribution_recommendations, task.evidence_reviewed, task.contribution_challenges, task.contribution_next_actions, task.blank_content]
    .some((value) => filled(value));

export function taskFacts(
  task: ApiAssignmentTask,
  extra: { supportingDocCount?: number; latestReviewAction?: string } = {},
): TaskFacts {
  return {
    ownerId: task.owner_id,
    ownerName: task.owner_name || "",
    reviewerId: task.reviewer_id,
    reviewerName: task.reviewer_name || "",
    purpose: task.task_purpose || "",
    expectedOutput: task.expected_output || "",
    dueDate: task.due_date,
    reportStarted: Boolean(task.report_started) || contributionText(task),
    supportingDocCount: extra.supportingDocCount ?? null,
    taskStatus: task.status || "",
    contributionStatus: task.contribution_status || "Draft",
    returned: extra.latestReviewAction === "TASK_REPORT_CHANGES_REQUESTED",
  };
}
