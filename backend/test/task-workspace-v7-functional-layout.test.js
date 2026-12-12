import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const screen=fs.readFileSync("src/modules/tasks/task-workspace-screen2-v5.css","utf8");
// The old screen was replaced by the step workspace (spec 2026-12-11); these checks now read the step page.
const header=fs.readFileSync("src/modules/tasks/steps/TaskStepPage.tsx","utf8");

test("Task V7 keeps workflow visible before secondary task controls",()=>{
  assert.match(screen,/REDESY Tasks V7 - functional workspace arrangement/);
  assert.match(screen,/\.governed-workflow-strip\s*\{[\s\S]*order:\s*-20/);
  assert.match(screen,/\.task-report-access-notice\s*\{[\s\S]*order:\s*-10/);
});

test("Task V7 compacts overview into a functional four-column information grid",()=>{
  // The four-column overview grid was the old header; the brief now lists only the fields that are filled in.
  assert.match(header,/\.filter\(\(\[, value\]\) => Boolean\(value && String\(value\)\.trim\(\)\)\)/);
});

test("Task V7 preserves all core overview information",()=>{
  for(const text of ["Purpose","Specific instructions","Expected findings","Expected output","Evidence required","Assignment area"]){
    assert.match(header,new RegExp(text,"i"));
  }
});

test("Task V7 keeps canonical task workflow and footer surfaces",()=>{
  assert.match(screen,/task-workspace-body\.task-screen-body/);
  assert.match(screen,/task-workspace-footer\.task-screen-footer/);
  assert.match(screen,/task-completion-rule/);
});
