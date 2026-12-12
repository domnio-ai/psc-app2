import { test } from "node:test";
import assert from "node:assert/strict";
import { researchStepForTab, researchTabForStep } from "./researchStepRoutes.ts";

test("old research tabs open the matching step", () => {
  assert.equal(researchStepForTab("Overview", "evidence"), "evidence");
  assert.equal(researchStepForTab("Work", "evidence"), "plan");
  assert.equal(researchStepForTab("Resources", "brief"), "evidence");
  assert.equal(researchStepForTab("Report", "brief"), "report");
  assert.equal(researchStepForTab("Review", "review"), "review");
  assert.equal(researchStepForTab("Review", "publish"), "publish");
  assert.equal(researchStepForTab("Activity", "plan"), "plan");
});

test("each step shows its tab content", () => {
  assert.deepEqual(
    (["brief", "plan", "evidence", "report", "review", "publish"] as const).map(researchTabForStep),
    ["Overview", "Work", "Resources", "Report", "Review", "Review"],
  );
});
