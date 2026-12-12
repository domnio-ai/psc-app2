import test from "node:test";
import assert from "node:assert/strict";
import { needsMe } from "./engine.ts";
import { taskFlow, taskStepDefs, type TaskFacts } from "./taskSteps.ts";

const base: TaskFacts = {
  ownerId: "u-owner", ownerName: "James Mwangi", reviewerId: "u-rev", reviewerName: "Dr. Achieng Otieno",
  purpose: "Compare establishment", expectedOutput: "Analysis note", dueDate: "2027-01-15",
  reportStarted: false, supportingDocCount: 1, taskStatus: "In Progress", contributionStatus: "Draft", returned: false,
};
const step = (f: TaskFacts, key: string) => taskFlow(f).steps.find((s) => s.key === key)!;

test("new task with owner+reviewer → current draft", () => {
  const flow = taskFlow(base);
  assert.equal(flow.current, "draft");
  assert.deepEqual(flow.steps.map((s) => s.label), ["Work", "Draft", "Review", "Finalise", "Complete"]);
  assert.equal(step(base, "draft").checks.find((c) => c.id === "report-started")?.ok, false);
});

test("no reviewer → work current, block Choose a reviewer", () => {
  const facts = { ...base, reviewerId: null, reviewerName: "" };
  const flow = taskFlow(facts);
  assert.equal(flow.current, "work");
  const reviewer = flow.steps[0].checks.find((c) => c.id === "reviewer")!;
  assert.deepEqual([reviewer.level, reviewer.ok, reviewer.label], ["block", false, "Choose a reviewer"]);
});

test("missing purpose, output and due date only warn", () => {
  const facts = { ...base, purpose: "", expectedOutput: " ", dueDate: null };
  const flow = taskFlow(facts);
  assert.equal(flow.current, "draft");
  assert.deepEqual(flow.steps[0].checks.filter((c) => !c.ok).map((c) => c.level), ["warn", "warn", "warn"]);
});

test("no supporting documents warns on Draft; unknown count adds no check", () => {
  assert.equal(step({ ...base, supportingDocCount: 0 }, "draft").checks.find((c) => c.id === "supporting-docs")?.level, "warn");
  assert.equal(step({ ...base, supportingDocCount: null }, "draft").checks.some((c) => c.id === "supporting-docs"), false);
});

test("status wins: Ready for Integration with no reviewer → current review, carried warn", () => {
  const flow = taskFlow({ ...base, reviewerId: null, contributionStatus: "Ready for Integration", reportStarted: true });
  assert.equal(flow.current, "review");
  assert.deepEqual(flow.carried.map((c) => c.label), ["From an earlier step: Choose a reviewer"]);
});

test("returned → current draft, returned true", () => {
  const flow = taskFlow({ ...base, reportStarted: true, returned: true });
  assert.equal(flow.current, "draft");
  assert.equal(step({ ...base, returned: true }, "draft").returned, true);
});

test("blocked → draft blocked", () => {
  assert.equal(step({ ...base, taskStatus: "Blocked", reportStarted: true }, "draft").blocked, true);
});

test("Integrated → current finalise", () => {
  assert.equal(taskFlow({ ...base, reportStarted: true, contributionStatus: "Integrated" }).current, "finalise");
});

test("Accepted → all done, current complete", () => {
  const flow = taskFlow({ ...base, reportStarted: true, contributionStatus: "Accepted" });
  assert.equal(flow.current, "complete");
  assert.ok(flow.steps.every((s) => s.state === "done"));
});

test("needsMe: owner on draft true, reviewer on draft false, reviewer on review true", () => {
  const draft = taskFlow(base);
  assert.equal(needsMe(taskStepDefs, draft, base, "u-owner"), true);
  assert.equal(needsMe(taskStepDefs, draft, base, "u-rev"), false);
  const inReview = { ...base, reportStarted: true, contributionStatus: "Ready for Integration" };
  assert.equal(needsMe(taskStepDefs, taskFlow(inReview), inReview, "u-rev"), true);
  assert.equal(needsMe(taskStepDefs, taskFlow(inReview), inReview, "u-owner"), false);
});

test("a resubmitted task under review is no longer marked returned", () => {
  const flow = taskFlow({ ...base, reportStarted: true, contributionStatus: "Ready for Integration", returned: true });
  assert.equal(flow.current, "review");
  assert.equal(flow.steps.find((s) => s.key === "draft")!.returned, false);
});
