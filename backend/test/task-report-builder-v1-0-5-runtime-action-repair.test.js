import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app=fs.readFileSync("src/App.tsx","utf8");
const workspace=fs.readFileSync("src/modules/assignments/components/TaskSectionWorkspace.tsx","utf8");
const panel=fs.readFileSync("src/modules/tasks/TaskReportSectionPanel.tsx","utf8");
const css=fs.readFileSync("src/modules/tasks/task-report-workspace.css","utf8");

test("Task save callback can propagate the actual runtime error",()=>{
  assert.match(app,/options\?: \{ throwOnError\?: boolean; autoSave\?: boolean \}/);
  assert.match(app,/if \(options\?\.throwOnError \|\| options\?\.autoSave\) \{\s*throw error instanceof Error/);
  assert.match(app,/\{ throwOnError: true, autoSave: saveOptions\?\.autoSave \},/);
});

test("Task preview callback propagates runtime errors while preserving the legacy call shape",()=>{
  assert.match(app,/A Task Report preview is already opening/);
  assert.match(app,/const opened = await openAssignmentTaskContributionPreview\(\{/);
  assert.match(app,/throwOnError: true/);
  assert.match(app,/sectionOverride\?\.throwOnError/);
});

test("Established Preview label and call contracts stay intact",()=>{
  assert.match(workspace,/workflowAction === "preview" \? "Opening\.\.\." : preview \? "Back to editing" : "Preview"/);
  assert.match(workspace,/props\.onPreviewReport\(latestValue, undefined\)/);
});
