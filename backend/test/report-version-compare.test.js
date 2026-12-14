import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { taskReportSections } from '../src/report-versions.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('one route returns submitted versions and the current draft for all three areas, with access checks',()=>{
  const routes=read('backend/src/report-versions.js');
  assert.match(read('backend/src/app.js'),/registerReportVersionRoutes\(app,\{authenticate,loadGeneratedDocumentAccess,canAccessResearch\}\)/);
  assert.match(routes,/app\.get\('\/api\/report-versions\/:area\/:id', authenticate/);
  assert.match(routes,/FROM generated_document_versions v/);
  assert.match(routes,/FROM research_report_versions v/);
  assert.match(routes,/FROM task_report_versions v/);
  assert.match(routes,/if \(!allowed\) return res\.status\(403\)/);
  assert.match(routes,/if \(!\(await canAccessResearch\(req\.user, id\)\)\) return res\.status\(403\)/);
  assert.match(routes,/scope\.userIds\?\.includes\(task\.owner_id\)/);
});

test('task reports compare as one document when written as a whole document, otherwise by field',()=>{
  assert.deepEqual(taskReportSections({report_mode:'blank',blank_content:'<p>Body</p>'}),[{title:'Report',html:'<p>Body</p>'}]);
  const structured=taskReportSections({report_mode:'structured',contribution_summary:'<p>Done</p>',contribution_findings:'<p>Found</p>'});
  assert.equal(structured[0].title,'Work completed');
  assert.equal(structured[0].html,'<p>Done</p>');
  assert.equal(structured.find((s)=>s.title==='Findings').html,'<p>Found</p>');
});

test('the compare dialog is available in the three editors and the assignment reader',()=>{
  assert.match(read('src/modules/assignments/components/AssignmentReportBuilder.tsx'),/versionCompare=\{\{ area: "assignment", id: report\.id \}\}/);
  assert.match(read('src/modules/tasks/TaskReportSectionPanel.tsx'),/versionCompare=\{taskId \? \{ area: "task", id: taskId \} : undefined\}/);
  // Research reports use the shared frame, which passes the report's own area to the compare view.
  assert.match(read('src/modules/research/components/LiveResearchReport.tsx'),/versionCompare=\{\{ area: "research", id: projectId \}\}/);
  assert.match(read('src/modules/assignments/components/AssignmentReportReader.tsx'),/<ReportVersionCompare area="assignment" id=\{document\.id\}/);
  const dialog=read('src/modules/report-editor/ReportVersionCompare.tsx');
  // Words are marked only inside paragraphs that are mostly the same.
  assert.match(dialog,/if \(inner\.length && kept \/ longest >= 0\.5\)/);
  assert.match(dialog,/No saved versions yet\./);
});
