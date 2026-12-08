import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

// Research report text typed without pressing Save Draft was lost when the record was closed.
test('the research report editor saves after a pause and when it is removed',()=>{
  // Research reports are edited in the shared frame, which autosaves through onSave({ autoSave: true }).
  const ws=read('src/modules/assignments/components/TaskSectionWorkspace.tsx');
  assert.match(ws,/props\.workspaceVariant === "research-report"\);/);
  assert.match(ws,/APP2_EDITOR_UNMOUNT_SAVE_V1/);
  const app=read('src/App.tsx');
  assert.match(app,/onSave=\{async \(latestValue, _reviewerId, saveOptions\) => \{\r?\n\s+if \(saveOptions\?\.autoSave\) \{/);
  // The background save stores the section only: no repository version, no editor reload.
  assert.match(app,/persistDraft: false,\r?\n\s+\}\);\r?\n\s+setResearchReport\(\(current\) => current\.map/);
});

test('assignment reports autosave like task reports, without reloading the editor',()=>{
  const ws=read('src/modules/assignments/components/TaskSectionWorkspace.tsx');
  // A live task report (Task 10) is saved by the collab service as it is typed: no autosave.
  assert.match(ws,/const autoSaveVariant =\n\s+!live &&\n\s+\(props\.workspaceVariant === "task-report" \|\|\n\s+props\.workspaceVariant === "assignment-report" \|\|\n\s+props\.workspaceVariant === "research-report"\);/);
  assert.match(ws,/if \(!autoSaveVariant \|\| !editMode\) return;/);
  assert.match(ws,/APP2_EDITOR_UNMOUNT_SAVE_V1/);
  assert.match(ws,/unmountSaveRef\.current\(\);\n\s+\}, \[\]\);/);
  const builder=read('src/modules/assignments/components/AssignmentReportBuilder.tsx');
  assert.match(builder,/if \(options\?\.autoSave\) return autoSaveSection\(latestValue \?\? content\);/);
  const auto=builder.slice(builder.indexOf('const autoSaveSection'),builder.indexOf('const openSection'));
  assert.doesNotMatch(auto,/refresh\(|setContent\(/,'background save must not reload or reset the editor');
});

test('the Blank document choice is remembered for assignment reports and wins over the server template',()=>{
  const ws=read('src/modules/assignments/components/TaskSectionWorkspace.tsx');
  // Task reports keep their existing key, so choices already saved in browsers still apply.
  assert.match(ws,/props\.workspaceVariant === "task-report"\n\s+\? taskReportTemplatePreferenceKey\(contextTitle \|\| reportTitle\)\n\s+: props\.workspaceVariant === "assignment-report"\n\s+\? taskReportTemplatePreferenceKey\(`assignment-report:\$\{contextTitle \|\| reportTitle\}`\)/);
  assert.match(ws,/readPersistedTaskTemplateId\(\) === "__blank__"\n\s+\? "__blank__"\n\s+: props\.currentTemplateId \|\| readPersistedTaskTemplateId\(\)/);
  assert.match(ws,/if \(current === "__blank__" \|\| persistedTemplateId === "__blank__"\) return "__blank__";/);
});
