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
  // A research report is now a live document: the collab service saves it as it is typed.
  const live=read('src/modules/research/components/LiveResearchReport.tsx');
  assert.match(live,/liveDocument=\{liveDocument\}/);
  assert.match(live,/workspaceVariant="research-report"/);
});

test('the Blank document choice is remembered for assignment reports and wins over the server template',()=>{
  const ws=read('src/modules/assignments/components/TaskSectionWorkspace.tsx');
  // Task reports keep their existing key, so choices already saved in browsers still apply.
  assert.match(ws,/props\.workspaceVariant === "task-report"\n\s+\? taskReportTemplatePreferenceKey\(contextTitle \|\| reportTitle\)\n\s+: props\.workspaceVariant === "assignment-report"\n\s+\? taskReportTemplatePreferenceKey\(`assignment-report:\$\{contextTitle \|\| reportTitle\}`\)/);
  assert.match(ws,/readPersistedTaskTemplateId\(\) === "__blank__"\n\s+\? "__blank__"\n\s+: props\.currentTemplateId \|\| readPersistedTaskTemplateId\(\)/);
  assert.match(ws,/if \(current === "__blank__" \|\| persistedTemplateId === "__blank__"\) return "__blank__";/);
});
