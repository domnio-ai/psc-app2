import { test } from "node:test";
import assert from "node:assert/strict";
import { assignmentWizardMissing } from "./assignmentWizard.ts";

const filled = {
  title: "County health audit", description: "Why", objective: "What", expectedOutput: "Final Assignment Report",
  leadId: "u1", division: "Research", startDate: "2026-12-12", dueDate: "2027-01-30",
};

test("a complete form has nothing missing on any step", () => {
  assert.deepEqual(assignmentWizardMissing(filled), [[], [], [], []]);
});

test("each step lists what it still needs", () => {
  const missing = assignmentWizardMissing({ ...filled, title: "Abc", objective: " ", leadId: null, dueDate: null });
  assert.deepEqual(missing, [["a title of at least 4 characters", "the objective"], ["the lead"], ["the due date"], []]);
});

test("the due date can't be before the start date", () => {
  assert.deepEqual(assignmentWizardMissing({ ...filled, dueDate: "2026-12-01" })[2], ["a due date on or after the start date"]);
});
