import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const workspace=fs.readFileSync(
  "src/modules/assignments/components/TaskSectionWorkspace.tsx",
  "utf8"
);

test("Task Report submit control still renders the governed action label",()=>{
  assert.match(workspace,/className="report-action-submit primary"/);
  assert.match(workspace,/Submit to Reviewer/);
  assert.match(workspace,/submissionBlockers\.length/);
});

test("reviewer and whole-document content governance remain enforced",()=>{
  assert.match(workspace,/Select reviewer to submit/);
  assert.match(workspace,/Add report content before submitting this Task Report/);
  assert.match(workspace,/if \(!reviewerId\) return/);
});
