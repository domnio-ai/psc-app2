import test from "node:test";
import assert from "node:assert/strict";
import type { ApiAssignment, ApiAssignmentTask } from "../../../api";
import { assignmentFacts, assignmentFlow, type AssignmentFacts } from "./assignmentSteps.ts";

const base: AssignmentFacts = {
  title: "HR policy review", objective: "Review CPSB HR policies", description: "", scope: "47 CPSBs", expectedOutput: "Report", dueDate: "2027-01-30",
  leadIds: ["u-lead"], leadName: "Dr. Achieng Otieno", memberCount: 1,
  taskCount: 2, tasksWithoutOwner: 0, tasksWithoutReviewer: 0, taskReportsApproved: 2, taskReportsUnfinalised: 0, lateTaskCount: 0,
  taskDetail: null, finalReportStarted: false, finalReportStatus: "", status: "In Progress", workflowStatus: "", reviewerIds: ["u-rev"], reviewerName: "Grace Wanjiru",
};
const blocks = (f: AssignmentFacts, key: string) =>
  assignmentFlow(f).steps.find((s) => s.key === key)!.checks.filter((c) => !c.ok && c.level === "block");

test("steps are Brief, Team, Tasks, Report, Review, Close", () => {
  assert.deepEqual(assignmentFlow(base).steps.map((s) => s.label), ["Brief", "Team", "Tasks", "Report", "Review", "Close"]);
});

test("empty brief → brief current, block title/objective", () => {
  const facts = { ...base, title: "", objective: "", description: "" };
  assert.equal(assignmentFlow(facts).current, "brief");
  assert.deepEqual(blocks(facts, "brief").map((c) => c.id), ["title", "objective"]);
});

test("description stands in for the objective", () => {
  assert.equal(blocks({ ...base, objective: "", description: "Why we do this" }, "brief").length, 0);
});

test("lead only → team current, block Add at least one member", () => {
  const facts = { ...base, memberCount: 0 };
  assert.equal(assignmentFlow(facts).current, "team");
  assert.deepEqual(blocks(facts, "team").map((c) => c.label), ["Add at least one member besides the lead"]);
});

test("two tasks, one unapproved → tasks current, block names the task", () => {
  const facts: AssignmentFacts = {
    ...base, taskReportsApproved: 1,
    taskDetail: [
      { id: "t1", title: "Policy inventory", ownerName: "A", reviewerName: "B", hasOwner: true, hasReviewer: true, approved: true },
      { id: "t2", title: "Staffing data analysis", ownerName: "James Mwangi", reviewerName: "B", hasOwner: true, hasReviewer: true, approved: false },
    ],
  };
  assert.equal(assignmentFlow(facts).current, "tasks");
  const [unapproved] = blocks(facts, "tasks");
  assert.match(unapproved.label, /"Staffing data analysis": the task report isn't approved yet \(with James Mwangi\)/);
  assert.equal(unapproved.fix?.action, "open-task:t2");
});

test("partial viewer: taskDetail null, counts 3 of 4 → block, no fix", () => {
  const facts = { ...base, taskCount: 4, taskReportsApproved: 3 };
  const [unapproved] = blocks(facts, "tasks");
  assert.equal(unapproved.label, "1 task report not approved yet");
  assert.equal(unapproved.fix?.action, undefined);
});

test("no tasks only warns: the assignment can be reported directly", () => {
  const facts = { ...base, taskCount: 0, taskReportsApproved: 0 };
  assert.deepEqual(blocks(facts, "tasks"), []);
  const warn = assignmentFlow(facts).steps[2].checks.find((c) => c.id === "has-tasks")!;
  assert.deepEqual([warn.level, warn.ok, warn.label], ["warn", false, "No tasks yet: the assignment will be reported directly"]);
  assert.equal(assignmentFlow(facts).current, "report");
});

test("with tasks, the tasks check reads as done in plain words", () => {
  const ok = assignmentFlow(base).steps[2].checks.find((c) => c.id === "has-tasks")!;
  assert.deepEqual([ok.ok, ok.label], [true, "Work is split into tasks"]);
});

test("tasks without reviewer block", () => {
  assert.ok(blocks({ ...base, tasksWithoutReviewer: 1 }, "tasks").some((c) => c.label === "1 task has no reviewer"));
});

test("Integrated-only tasks → warn approved but not yet finalised", () => {
  const flow = assignmentFlow({ ...base, taskReportsUnfinalised: 2 });
  const warn = flow.steps[2].checks.find((c) => c.id === "unfinalised")!;
  assert.deepEqual([warn.level, warn.ok, warn.label], ["warn", false, "2 task reports approved but not yet finalised"]);
  assert.equal(flow.current, "report");
});

test("late tasks warn", () => {
  assert.equal(assignmentFlow({ ...base, lateTaskCount: 1 }).steps[2].checks.find((c) => c.id === "late")?.ok, false);
});

test("legacy submitted: submitted + a task without reviewer → current review, carried warn", () => {
  const flow = assignmentFlow({ ...base, tasksWithoutReviewer: 1, workflowStatus: "Submitted for review", finalReportStarted: true });
  assert.equal(flow.current, "review");
  assert.ok(flow.carried.some((c) => c.label === "From an earlier step: 1 task has no reviewer"));
});

test("report started but not submitted → report current", () => {
  assert.equal(assignmentFlow({ ...base, finalReportStarted: true }).current, "report");
});

test("completed → current close done", () => {
  const flow = assignmentFlow({ ...base, status: "Completed" });
  assert.equal(flow.current, "close");
  assert.ok(flow.steps.every((s) => s.state === "done"));
});

test("assignmentFacts from a record and its tasks", () => {
  const assignment = {
    id: "a1", title: "T", description: "", objective: "O", scope: "", expected_output: "", division: "D", status: "In Progress", priority: "High", due_date: null,
    members: [{ id: "u-lead", name: "Lead Person", role: "Lead" }, { id: "u-m", name: "Member", role: "Member" }],
  } as ApiAssignment;
  const task = (id: string, extra: Partial<ApiAssignmentTask>) => ({ id, title: id, owner_id: "o", owner_name: "O", reviewer_id: "r", reviewer_name: "R", status: "In Progress", contribution_status: "Draft", due_date: null, ...extra }) as ApiAssignmentTask;
  const facts = assignmentFacts(assignment, [
    task("t1", { contribution_status: "Integrated" }),
    task("t2", { reviewer_id: null, due_date: "2026-01-01" }),
    task("t3", { archived_at: "2026-02-02" }),
  ], { today: "2026-12-11" });
  assert.deepEqual(facts.leadIds, ["u-lead"]);
  assert.equal(facts.leadName, "Lead Person");
  assert.equal(facts.memberCount, 1);
  assert.deepEqual([facts.taskCount, facts.tasksWithoutReviewer, facts.taskReportsApproved, facts.taskReportsUnfinalised, facts.lateTaskCount], [2, 1, 1, 1, 1]);
  assert.equal(facts.taskDetail?.length, 2);
  const summary = assignmentFacts({ ...assignment, task_count: 5, accepted_task_report_count: 2, task_reports_approved_count: 3, tasks_without_reviewer_count: 1 }, null);
  assert.equal(summary.taskDetail, null);
  assert.deepEqual([summary.taskCount, summary.taskReportsApproved, summary.tasksWithoutReviewer], [5, 3, 1]);
});

test("server workflow words before the report don't skip the setup steps", () => {
  for (const workflowStatus of ["Task Reporting", "Ready for Final Report", "In Progress"]) {
    assert.equal(assignmentFlow({ ...base, memberCount: 0, workflowStatus }).current, "team", workflowStatus);
  }
});

test("final report status drives Report, Review and Close", () => {
  assert.equal(assignmentFlow({ ...base, memberCount: 0, finalReportStarted: true, finalReportStatus: "Submitted", workflowStatus: "Final Report Review" }).current, "review");
  assert.equal(assignmentFlow({ ...base, finalReportStarted: true, finalReportStatus: "Approved", workflowStatus: "Approved · Finalization Pending" }).current, "close");
  const done = assignmentFlow({ ...base, finalReportStarted: true, finalReportStatus: "Final", workflowStatus: "Completed" });
  assert.ok(done.steps.every((s) => s.state === "done"));
});

test("changes requested on the final report → report returned", () => {
  const flow = assignmentFlow({ ...base, finalReportStarted: true, finalReportStatus: "Changes Requested", workflowStatus: "Changes Requested" });
  assert.equal(flow.current, "report");
  assert.equal(flow.steps[3].returned, true);
});

test("the final report reviewer on a list row is the Review step's actor", () => {
  const assignment = { id: "a1", title: "T", description: "", division: "D", status: "In Progress", priority: "High", due_date: null, members: [],
    final_report_reviewer_id: "u-rev", final_report_reviewer_name: "Grace Wanjiru" } as unknown as ApiAssignment;
  const facts = assignmentFacts(assignment, null);
  assert.deepEqual([facts.reviewerIds, facts.reviewerName], [["u-rev"], "Grace Wanjiru"]);
});

test("a returned final report stays on Report even when an old task has no reviewer", () => {
  const flow = assignmentFlow({ ...base, finalReportStarted: true, finalReportStatus: "Changes Requested", tasksWithoutReviewer: 1 });
  assert.equal(flow.current, "report");
  assert.equal(flow.steps.find((s) => s.key === "report")!.returned, true);
  assert.ok(flow.carried.some((c) => c.label.includes("1 task has no reviewer")));
});

test("a rejected final report can be resubmitted: Report is current and marked returned", () => {
  const flow = assignmentFlow({ ...base, finalReportStarted: true, finalReportStatus: "Rejected", memberCount: 0 });
  assert.equal(flow.current, "report");
  assert.equal(flow.steps.find((s) => s.key === "report")!.returned, true);
});

test("a viewer sees all tasks only when they received every non-archived task", async () => {
  const { seesAllTasks } = await import("./assignmentSteps.ts");
  const t = (id: string, archived = false) => ({ id, archived_at: archived ? "2026-12-01" : null }) as unknown as ApiAssignmentTask;
  assert.equal(seesAllTasks([t("1"), t("2")], 5), false, "team-scope manager with 2 of 5");
  assert.equal(seesAllTasks([t("1"), t("2"), t("3", true)], 2), true);
  assert.equal(seesAllTasks([], 0), true);
  assert.equal(seesAllTasks([], 3), false, "none of the tasks are in the viewer's scope");
});

const detail = (id: string, extra: Partial<NonNullable<AssignmentFacts["taskDetail"]>[number]> = {}) => ({
  id, title: id, ownerName: "Mary", reviewerName: "Grace", hasOwner: true, hasReviewer: true, approved: true, unfinalised: false, late: false, ...extra,
});
const warnings = (f: AssignmentFacts, key: string) =>
  assignmentFlow(f).steps.find((s) => s.key === key)!.checks.filter((c) => !c.ok && c.level === "warn");

test("unfinalised and late task warnings name each task and open it", () => {
  const f = { ...base, taskCount: 2, taskReportsApproved: 2, taskReportsUnfinalised: 1, lateTaskCount: 1,
    taskDetail: [detail("Payroll audit", { unfinalised: true }), detail("County survey", { late: true })] };
  const labels = warnings(f, "tasks").map((c) => [c.label, c.fix?.action]);
  assert.deepEqual(labels, [
    ['"Payroll audit": the task report is approved but not yet finalised (with Mary)', "open-task:Payroll audit"],
    ['"County survey" is running or finished late (with Mary)', "open-task:County survey"],
  ]);
});

test("a viewer who sees only some tasks gets the ones they see by name, and the rest counted", () => {
  const f = { ...base, taskCount: 3, taskReportsApproved: 1, taskDetailComplete: false,
    taskDetail: [detail("Payroll audit", { approved: false })] };
  const labels = blocks(f, "tasks").map((c) => [c.label, c.fix?.action ?? c.fix?.step]);
  assert.deepEqual(labels, [
    ['"Payroll audit": the task report isn\'t approved yet (with Mary)', "open-task:Payroll audit"],
    ["1 more task report not approved yet, in tasks you can't open", "tasks"],
  ]);
});

test("assignmentFacts keeps a partial task list and marks it incomplete", () => {
  const assignment = { id: "a1", title: "T", status: "In Progress", members: [], task_count: 3, task_reports_approved_count: 1 } as unknown as ApiAssignment;
  const facts = assignmentFacts(assignment, [{ id: "t1", title: "t1", owner_id: "o", reviewer_id: "r", contribution_status: "Draft" } as ApiAssignmentTask], { partial: true });
  assert.equal(facts.taskDetailComplete, false);
  assert.equal(facts.taskDetail?.length, 1);
  assert.deepEqual([facts.taskCount, facts.taskReportsApproved], [3, 1]);
});
