import { test } from "node:test";
import assert from "node:assert/strict";
import { taskWizardMissing } from "./taskWizard.ts";

const draft = { assignmentId: "a1", title: "Field visit", ownerId: "u1", startDate: "2026-12-12", dueDate: "2026-12-20", purpose: "Check the records at two county offices.", description: "Visit both offices and inspect the registers." };

test("a complete task draft has nothing missing", () => {
  assert.deepEqual(taskWizardMissing(draft), [[], [], [], []]);
});

test("each task step lists what it still needs", () => {
  assert.deepEqual(taskWizardMissing({ ...draft, assignmentId: "", title: " ", ownerId: "", dueDate: "" }), [
    ["the assignment", "a title"], ["the owner"], ["the due date"], [],
  ]);
  assert.deepEqual(taskWizardMissing({ ...draft, purpose: "", description: "short" })[0], [
    "the purpose (10 characters or more)", "a description of the work (10 characters or more)",
  ]);
  assert.deepEqual(taskWizardMissing({ ...draft, dueDate: "2026-12-01" })[2], ["a due date on or after the start date"]);
});
