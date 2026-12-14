import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
// The old screen was replaced by the step workspace (spec 2026-12-11); these checks now read the step page.
const header=fs.readFileSync("src/modules/workflow/steps/taskSteps.ts","utf8")+fs.readFileSync("src/modules/tasks/steps/TaskStepPage.tsx","utf8");
const access=fs.readFileSync("src/modules/tasks/TaskReportAccessPanel.tsx","utf8");
const screen=fs.readFileSync("src/modules/tasks/task-workspace-screen2-v5.css","utf8");
const report=fs.readFileSync("src/modules/tasks/task-report-work-v5.css","utf8");

test("Task V1.1 makes unassigned and reviewer-pending states explicit",()=>{
  assert.match(header,/check\("owner", "block", Boolean\(f\.ownerId\), "Choose who owns this task"/);
  assert.match(header,/check\("reviewer", "block", Boolean\(f\.reviewerId\), "Choose a reviewer"/);
  assert.match(header,/A manager or the assignment lead sets the owner and reviewer\./);
});
test("Task V1.1 removes ambiguous Attach report wording",()=>{
  assert.match(header,/\+ Attach a document/);
  assert.doesNotMatch(header,/\+ Attach report/);
});
test("Task V1.1 report access supports the current blank-body and compact-progress layouts",()=>{
  assert.match(access,/task-report-blank-work-panel/);
  assert.match(access,/task-report-blank-status/);
  assert.match(access,/task-report-simple-progress/);
  assert.match(access,/task-report-simple-footer/);
  assert.match(access,/task-report-next-action-button/);
  assert.match(report,/task-report-blank-work-panel/);
  assert.match(report,/task-report-simple-progress/);
});
test("Task V1.1 keeps existing report lifecycle calls unchanged",()=>{
  assert.match(access,/onContinueReport/);
  assert.match(access,/onPreviewLockedReport/);
  assert.match(access,/submissionReady/);
});
test("Task V1.1 keeps operational state styling in canonical Task stylesheets",()=>{
  assert.match(screen,/REDESY Task Workspace V1\.1 - operational screen hierarchy/);
  assert.match(screen,/task-next-responsibility\.is-blocked/);
  assert.match(report,/REDESY Task Workspace V1\.1 - operational report surface/);
});
