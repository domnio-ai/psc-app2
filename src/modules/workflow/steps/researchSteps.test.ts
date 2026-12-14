import test from "node:test";
import assert from "node:assert/strict";
import type { ResearchProject } from "../../../api";
import { needsMe } from "./engine.ts";
import { researchFacts, researchFlow, researchStepDefs, type ResearchFacts } from "./researchSteps.ts";

const base: ResearchFacts = {
  title: "Remote work readiness", question: "How ready is the service?", objectives: "Measure readiness", methodology: "Survey", endDate: "2027-02-28",
  leadId: "u-lead", leadName: "Grace Wanjiru", reviewerIds: ["u-rev"], reviewerName: "Dr. A. Otieno",
  milestoneCount: 2, pendingMilestones: 0, oversightManagerId: "u-mgr", evidenceCount: 3,
  reportStarted: false, latestReportStatus: null, projectStatus: "In Progress",
};
const blocks = (f: ResearchFacts, key: string) =>
  researchFlow(f).steps.find((s) => s.key === key)!.checks.filter((c) => !c.ok && c.level === "block").map((c) => c.id);

test("steps are Brief, Plan, Evidence, Report, Review, Publish", () => {
  assert.deepEqual(researchFlow(base).steps.map((s) => s.label), ["Brief", "Plan", "Evidence", "Report", "Review", "Publish"]);
});

test("missing question and objectives block the brief", () => {
  const facts = { ...base, question: "", objectives: " " };
  assert.equal(researchFlow(facts).current, "brief");
  assert.deepEqual(blocks(facts, "brief"), ["question", "objectives"]);
});

test("planning with question+objectives, no reviewer → plan current", () => {
  const facts = { ...base, reviewerIds: [] };
  assert.equal(researchFlow(facts).current, "plan");
  assert.deepEqual(blocks(facts, "plan"), ["reviewer"]);
});

test("no milestones and no oversight manager only warn", () => {
  const flow = researchFlow({ ...base, milestoneCount: 0, oversightManagerId: null });
  assert.deepEqual(flow.steps[1].checks.filter((c) => !c.ok).map((c) => c.level), ["warn", "warn"]);
});

test("no evidence → evidence current, block", () => {
  const facts = { ...base, evidenceCount: 0 };
  assert.equal(researchFlow(facts).current, "evidence");
  assert.deepEqual(blocks(facts, "evidence"), ["evidence"]);
});

test("pending milestones warn on the plan step, where milestones are managed", () => {
  assert.equal(researchFlow({ ...base, pendingMilestones: 1 }).steps[1].checks.find((c) => c.id === "milestones-pending")?.ok, false);
});

test("report started, not submitted → report current", () => {
  assert.equal(researchFlow({ ...base, reportStarted: true }).current, "report");
});

test("submitted → review current; reviewer needs to act", () => {
  const facts = { ...base, reportStarted: true, latestReportStatus: "Submitted" as const };
  const flow = researchFlow(facts);
  assert.equal(flow.current, "review");
  assert.equal(needsMe(researchStepDefs, flow, facts, "u-rev"), true);
  assert.equal(needsMe(researchStepDefs, flow, facts, "u-lead"), false);
});

test("rejected → report current, returned+blocked", () => {
  const flow = researchFlow({ ...base, reportStarted: true, latestReportStatus: "Rejected" });
  assert.equal(flow.current, "report");
  const report = flow.steps.find((s) => s.key === "report")!;
  assert.deepEqual([report.returned, report.blocked], [true, true]);
});

test("changes requested → report returned, not blocked", () => {
  const report = researchFlow({ ...base, reportStarted: true, latestReportStatus: "Changes Requested" }).steps[3];
  assert.deepEqual([report.returned, report.blocked], [true, false]);
});

test("approved → publish current, reviewer needsMe", () => {
  const facts = { ...base, reportStarted: true, latestReportStatus: "Approved" as const };
  const flow = researchFlow(facts);
  assert.equal(flow.current, "publish");
  assert.equal(needsMe(researchStepDefs, flow, facts, "u-rev"), true);
});

test("legacy published with no reviewer → publish done, carried warn", () => {
  const flow = researchFlow({ ...base, reviewerIds: [], projectStatus: "Completed", latestReportStatus: "Approved", reportStarted: true });
  assert.ok(flow.steps.every((s) => s.state === "done"));
  assert.deepEqual(flow.carried.map((c) => c.label), ["From an earlier step: Choose at least one reviewer"]);
});

test("researchFacts from a project", () => {
  const project = {
    id: "p1", title: "T", summary: "", research_question: "Q", objectives: "O", methodology: "", status: "Planning", start_date: null, end_date: null,
    assignment_id: null, lead_id: "u-lead", lead_name: "Lead", oversight_manager_id: null, collaborators: [],
    reviewers: [{ id: "r1", reviewer_id: "u-rev", name: "Rev", role: "", division: "", review_role: "", assigned_at: "" }],
    assignments: [], assignment_requests: [],
    milestones: [
      { id: "m1", title: "", description: "", owner_id: "", owner_name: "", due_date: "", priority: "Normal", status: "Pending" },
      { id: "m2", title: "", description: "", owner_id: "", owner_name: "", due_date: "", priority: "Normal", status: "Completed" },
    ],
  } as ResearchProject;
  const fromRow = researchFacts({ ...project, evidence_count: 2, report_started: true, latest_report_status: "Submitted" });
  assert.deepEqual([fromRow.reviewerIds, fromRow.milestoneCount, fromRow.pendingMilestones, fromRow.evidenceCount, fromRow.reportStarted, fromRow.latestReportStatus],
    [["u-rev"], 2, 1, 2, true, "Submitted"]);
  const fromRecord = researchFacts(project, { sources: 1, linkedDocs: 2, reportStarted: false, latestVersion: null });
  assert.deepEqual([fromRecord.evidenceCount, fromRecord.reportStarted, fromRecord.latestReportStatus], [3, false, null]);
});

test("changes requested with the reviewer since removed: Report is current, not Plan", () => {
  const flow = researchFlow({ ...base, reportStarted: true, latestReportStatus: "Changes Requested", reviewerIds: [], reviewerName: "" });
  assert.equal(flow.current, "report");
  assert.equal(flow.steps.find((s) => s.key === "report")!.returned, true);
});

test("pending milestones are named, with their owner", () => {
  const f = { ...base, pendingMilestones: 2, pendingMilestoneNames: ["Field visits (with Mary)", "Data cleaning"] };
  const labels = researchFlow(f).steps.find((s) => s.key === "plan")!.checks.filter((c) => !c.ok && c.id.startsWith("milestone-pending")).map((c) => c.label);
  assert.deepEqual(labels, ['Milestone "Field visits (with Mary)" is still marked Pending: update its status', 'Milestone "Data cleaning" is still marked Pending: update its status']);
});

test("a pending milestone's Fix goes to that milestone's status", () => {
  const f = { ...base, pendingMilestones: 1, pendingMilestoneNames: ["Field visits (with Mary)"], pendingMilestoneTitles: ["Field visits"] };
  const fix = researchFlow(f).steps.find((s) => s.key === "plan")!.checks.find((c) => c.id === "milestone-pending:0")?.fix;
  assert.equal(fix?.action, "milestone-status:Field visits");
});

test("researchFacts lists pending milestone names", () => {
  const facts = researchFacts({ id: "p", title: "T", milestones: [
    { id: "m1", title: "Field visits", owner_name: "Mary", status: "Pending" },
    { id: "m2", title: "Scoping", owner_name: "", status: "Completed" },
  ] } as unknown as Parameters<typeof researchFacts>[0]);
  assert.deepEqual(facts.pendingMilestoneNames, ["Field visits (with Mary)"]);
});
