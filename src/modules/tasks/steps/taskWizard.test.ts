import { test } from "node:test";
import assert from "node:assert/strict";
import { taskWizardMissing } from "./taskWizard.ts";

const draft = { assignmentId: "a1", title: "Field visit", ownerId: "u1", startDate: "2026-12-12", dueDate: "2026-12-20" };

test("a complete task draft has nothing missing", () => {
  assert.deepEqual(taskWizardMissing(draft), [[], [], [], []]);
});

test("each task step lists what it still needs", () => {
  assert.deepEqual(taskWizardMissing({ ...draft, assignmentId: "", title: " ", ownerId: "", dueDate: "" }), [
    ["the assignment", "a title"], ["the owner"], ["the due date"], [],
  ]);
  assert.deepEqual(taskWizardMissing({ ...draft, dueDate: "2026-12-01" })[2], ["a due date on or after the start date"]);
});
