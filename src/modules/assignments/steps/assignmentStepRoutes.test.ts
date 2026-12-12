import { test } from "node:test";
import assert from "node:assert/strict";
import { assignmentStepFromSlug, assignmentStepTab } from "./assignmentStepRoutes.ts";

test("step addresses open that step", () => {
  for (const step of ["brief", "team", "tasks", "report", "review", "close"] as const) {
    assert.deepEqual(assignmentStepFromSlug(step), { step, activity: false });
  }
});

test("old tab addresses map to steps", () => {
  assert.deepEqual(assignmentStepFromSlug("overview"), { step: null, activity: false });
  assert.deepEqual(assignmentStepFromSlug("evidence"), { step: "brief", activity: false });
  assert.deepEqual(assignmentStepFromSlug("reports"), { step: "report", activity: false });
  assert.deepEqual(assignmentStepFromSlug("activity"), { step: null, activity: true });
  assert.deepEqual(assignmentStepFromSlug("nonsense"), { step: null, activity: false });
});

test("each step refreshes the data it shows", () => {
  assert.equal(assignmentStepTab("brief"), "Documents");
  assert.equal(assignmentStepTab("team"), "Overview");
  assert.equal(assignmentStepTab("tasks"), "Overview");
  assert.equal(assignmentStepTab("report"), "Reports");
  assert.equal(assignmentStepTab("close"), "Reports");
});
