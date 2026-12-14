import type { ApiAssignment, ApiAssignmentTask, AssignmentListCounts } from "../../../api";
import { assignmentGovernedStageIndex } from "../governedWorkflowModel.ts";
import { deriveStepFlow } from "./engine.ts";
import type { StepCheck, StepDefinition, StepFlow } from "./types.ts";

export type AssignmentStepKey = "brief" | "team" | "tasks" | "report" | "review" | "close";

export type AssignmentTaskDetail = {
  id: string;
  title: string;
  ownerName: string;
  reviewerName: string;
  hasOwner: boolean;
  hasReviewer: boolean;
  approved: boolean;
  /** Approved but not yet finalised (Integrated). */
  unfinalised: boolean;
  late: boolean;
};

export type AssignmentFacts = {
  title: string;
  objective: string;
  description: string;
  scope: string;
  expectedOutput: string;
  dueDate: string | null;
  leadIds: string[];
  leadName: string;
  /** Members besides the lead(s). */
  memberCount: number;
  taskCount: number;
  tasksWithoutOwner: number;
  tasksWithoutReviewer: number;
  taskReportsApproved: number;
  taskReportsUnfinalised: number;
  lateTaskCount: number;
  /** The tasks this viewer can open; null for a list row, where only counts are used. */
  taskDetail: AssignmentTaskDetail[] | null;
  /** False when the viewer sees only some tasks (team-scope managers): the counts cover the rest. */
  taskDetailComplete?: boolean;
  finalReportStarted: boolean;
  /** Status of the final assignment report (Draft, Submitted, Under Review, Changes Requested, Approved, Final). */
  finalReportStatus: string;
  status: string;
  workflowStatus: string;
  reviewerIds: string[];
  reviewerName: string;
};

const filled = (value: string | null | undefined) => Boolean(value && value.trim());
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** 2 = submitted, 3 = approved, 4 = closed. The final report's status leads; the governed model only
 *  counts from 2 up, because the server's workflow words before the report ("Task Reporting",
 *  "Ready for Final Report") read as its report stage. */
function stage(f: AssignmentFacts): number {
  const report = f.finalReportStatus;
  const fromReport = report === "Final" ? 4 : report === "Approved" ? 3 : report === "Submitted" || report === "Under Review" ? 2 : 0;
  const governed = assignmentGovernedStageIndex(f.status, f.workflowStatus, 0, "");
  return Math.max(fromReport, governed >= 2 ? governed : 0);
}
const check = (id: string, level: StepCheck["level"], ok: boolean, label: string, fix?: { action?: string; step?: AssignmentStepKey; field?: string }): StepCheck => ({
  id, level, ok, label, ...(fix ? { fix: { ...fix, label } } : {}),
});

function taskChecks(f: AssignmentFacts): StepCheck[] {
  // Tasks are optional: with none, the assignment is reported directly (as today).
  const checks: StepCheck[] = [check("has-tasks", "warn", f.taskCount > 0, f.taskCount > 0 ? "Work is split into tasks" : "No tasks yet: the assignment will be reported directly", { action: "new-task", step: "tasks" })];
  const withOwner = (task: AssignmentTaskDetail) => (task.ownerName ? ` (with ${task.ownerName})` : "");
  const open = (task: AssignmentTaskDetail) => ({ action: `open-task:${task.id}` });
  const named = f.taskDetail ?? [];
  const complete = Boolean(f.taskDetail) && f.taskDetailComplete !== false;
  // Whatever the viewer can't open is still counted, so nothing pending is hidden.
  const rest = (key: string, total: number, shown: number, one: string, many: string, level: StepCheck["level"]) => {
    const more = Math.max(0, total - shown);
    if (complete || (more === 0 && named.length)) return;
    const label = named.length ? `${more} more ${more === 1 ? one : many}, in tasks you can't open` : plural(more, one, many);
    checks.push(check(key, level, more === 0, label, { step: "tasks" }));
  };
  for (const task of named) {
    if (!task.hasOwner) checks.push(check(`owner:${task.id}`, "block", false, `"${task.title}" has no owner`, open(task)));
    if (!task.hasReviewer) checks.push(check(`reviewer:${task.id}`, "block", false, `"${task.title}" has no reviewer`, open(task)));
  }
  rest("owners", f.tasksWithoutOwner, named.filter((t) => !t.hasOwner).length, "task has no owner", "tasks have no owner", "block");
  rest("reviewers", f.tasksWithoutReviewer, named.filter((t) => !t.hasReviewer).length, "task has no reviewer", "tasks have no reviewer", "block");
  for (const task of named.filter((t) => !t.approved)) {
    checks.push(check(`approved:${task.id}`, "block", false, `"${task.title}": the task report isn't approved yet${withOwner(task)}`, open(task)));
  }
  const unapproved = Math.max(0, f.taskCount - f.taskReportsApproved);
  rest("approved", unapproved, named.filter((t) => !t.approved).length, "task report not approved yet", "task reports not approved yet", "block");
  if (complete && f.taskCount > 0 && f.taskReportsApproved >= f.taskCount) {
    checks.push(check("all-approved", "block", true, `${f.taskReportsApproved} of ${f.taskCount} tasks have approved reports`));
  }
  for (const task of named.filter((t) => t.unfinalised)) {
    checks.push(check(`unfinalised:${task.id}`, "warn", false, `"${task.title}": the task report is approved but not yet finalised${withOwner(task)}`, open(task)));
  }
  rest("unfinalised", f.taskReportsUnfinalised, named.filter((t) => t.unfinalised).length, "task report approved but not yet finalised", "task reports approved but not yet finalised", "warn");
  for (const task of named.filter((t) => t.late)) {
    checks.push(check(`late:${task.id}`, "warn", false, `"${task.title}" is running or finished late${withOwner(task)}`, open(task)));
  }
  rest("late", f.lateTaskCount, named.filter((t) => t.late).length, "task is running or finished late", "tasks are running or finished late", "warn");
  return checks;
}

const leadsOf = (f: AssignmentFacts) => f.leadIds;
const leadName = (f: AssignmentFacts) => f.leadName || "the assignment lead";

export const assignmentStepDefs: StepDefinition<AssignmentStepKey, AssignmentFacts>[] = [
  {
    key: "brief",
    label: "Brief",
    unlockHint: "Start here",
    checks: (f) => [
      check("title", "block", filled(f.title), "Give the assignment a title", { action: "edit-brief", step: "brief", field: "Title" }),
      check("objective", "block", filled(f.objective) || filled(f.description), "Say what the assignment is for", { action: "edit-brief", step: "brief", field: "Objective" }),
      check("scope", "warn", filled(f.scope), "Describe the scope", { action: "edit-brief", step: "brief", field: "Scope" }),
      check("expected-output", "warn", filled(f.expectedOutput), "Say what the assignment should produce", { action: "edit-brief", step: "brief", field: "Expected output" }),
      check("due-date", "warn", Boolean(f.dueDate), "Set a due date", { action: "edit-brief", step: "brief", field: "Due date" }),
    ],
    actors: leadsOf,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to complete the brief`,
  },
  {
    key: "team",
    label: "Team",
    unlockHint: "After the brief",
    checks: (f) => [
      check("lead", "block", f.leadIds.length > 0, "Choose an assignment lead", { action: "edit-team", step: "team", field: "Assignment lead" }),
      check("members", "block", f.memberCount > 0, "Add at least one member besides the lead", { action: "add-member", step: "team" }),
    ],
    actors: leadsOf,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to set up the team`,
  },
  {
    key: "tasks",
    label: "Tasks",
    unlockHint: "After the team",
    checks: taskChecks,
    actors: leadsOf,
    waitingLabel: () => "Waiting for the task reports to be approved",
  },
  {
    key: "report",
    label: "Report",
    unlockHint: "When tasks are done",
    checks: (f) => [check("report-started", "block", f.finalReportStarted, "Start the final assignment report", { action: "open-report", step: "report" })],
    statusDone: (f) => stage(f) >= 2,
    actors: leadsOf,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to submit the final report`,
  },
  {
    key: "review",
    label: "Review",
    unlockHint: "After the report",
    checks: () => [],
    statusDone: (f) => stage(f) >= 3,
    actors: (f) => f.reviewerIds,
    waitingLabel: (f) => `Waiting for ${f.reviewerName || "the reviewer"} to review`,
  },
  {
    key: "close",
    label: "Close",
    unlockHint: "After approval",
    checks: () => [],
    statusDone: (f) => stage(f) >= 4,
    actors: leadsOf,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to close the assignment`,
  },
];

const statusStepFor = (index: number): AssignmentStepKey | null =>
  index >= 3 ? "close" : index === 2 ? "review" : null;

export function assignmentFlow(f: AssignmentFacts): StepFlow<AssignmentStepKey> {
  // The governed index is called without the viewed tab, so clicking a step never moves the bar.
  // A report sent back (changes requested, or rejected: the server lets the lead resubmit) has
  // passed the setup steps, so the record stays on Report and old setup gaps only warn.
  const sentBack = f.finalReportStatus === "Changes Requested" || f.finalReportStatus === "Rejected";
  return deriveStepFlow(assignmentStepDefs, f, {
    statusStep: statusStepFor(stage(f)) ?? (sentBack ? "report" : null),
    returned: sentBack ? "report" : null,
  });
}

const approved = (task: ApiAssignmentTask) => task.contribution_status === "Integrated" || task.contribution_status === "Accepted";
const dayOf = (value: string | null | undefined) => (value ? String(value).slice(0, 10) : "");

export function assignmentFacts(
  a: ApiAssignment & AssignmentListCounts,
  tasks: ApiAssignmentTask[] | null,
  extra: { reviewerIds?: string[]; reviewerName?: string; today?: string; partial?: boolean } = {},
): AssignmentFacts {
  const members = a.members || [];
  const leads = members.filter((member) => member.role === "Lead");
  const visible = tasks?.filter((task) => !task.archived_at) ?? null;
  // A partial list names what the viewer can open; the counts still come from the whole assignment.
  const live = extra.partial ? null : visible;
  const today = extra.today || new Date().toISOString().slice(0, 10);
  const isLate = (task: ApiAssignmentTask) => {
    const due = dayOf(task.due_date);
    if (!due) return false;
    if (approved(task)) return dayOf(task.contribution_ready_at) > due;
    return today > due;
  };
  return {
    title: a.title || "",
    objective: a.objective || "",
    description: a.description || "",
    scope: a.scope || "",
    expectedOutput: a.expected_output || "",
    dueDate: a.due_date,
    leadIds: leads.map((lead) => lead.id),
    leadName: leads[0]?.name || "",
    memberCount: members.length - leads.length,
    taskCount: live ? live.length : Number(a.task_count || 0),
    tasksWithoutOwner: live ? live.filter((t) => !t.owner_id).length : Number(a.tasks_without_owner_count || 0),
    tasksWithoutReviewer: live ? live.filter((t) => !t.reviewer_id).length : Number(a.tasks_without_reviewer_count || 0),
    taskReportsApproved: live ? live.filter(approved).length : Number(a.task_reports_approved_count ?? a.accepted_task_report_count ?? 0),
    taskReportsUnfinalised: live ? live.filter((t) => t.contribution_status === "Integrated").length : Number(a.task_reports_unfinalised_count || 0),
    lateTaskCount: live ? live.filter(isLate).length : Number(a.late_task_count || 0),
    taskDetail: visible
      ? visible.map((t) => ({ id: t.id, title: t.title, ownerName: t.owner_name || "", reviewerName: t.reviewer_name || "", hasOwner: Boolean(t.owner_id), hasReviewer: Boolean(t.reviewer_id), approved: approved(t), unfinalised: t.contribution_status === "Integrated", late: isLate(t) }))
      : null,
    taskDetailComplete: !extra.partial,
    finalReportStarted: Boolean(a.final_report_started) || Boolean(a.final_report_status),
    finalReportStatus: a.final_report_status || "",
    status: a.status || "",
    workflowStatus: a.workflow_status || "",
    reviewerIds: extra.reviewerIds || (a.final_report_reviewer_id ? [a.final_report_reviewer_id] : []),
    reviewerName: extra.reviewerName || a.final_report_reviewer_name || "",
  };
}

/** True when the viewer received every non-archived task of the assignment. Team-scope managers
 *  see only their own people's tasks, so this is decided from the data, not from the role. */
export function seesAllTasks(visible: ApiAssignmentTask[], taskCount: number | undefined): boolean {
  return visible.filter((task) => !task.archived_at).length >= (taskCount ?? 0);
}
