import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoOpenReportComments } from '../src/report-comments.js';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('comments are anchored by quoted text with replies and resolution, one store for three areas',()=>{
  const sql=read('backend/migrations/20261202_03_report_comments.sql');
  assert.match(sql,/CHECK\(area IN\('assignment','research','task'\)\)/);
  assert.match(sql,/quote TEXT NOT NULL DEFAULT ''/);
  assert.match(sql,/parent_id UUID REFERENCES report_comments\(id\) ON DELETE CASCADE/);
  assert.match(sql,/resolved_at TIMESTAMPTZ/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_03_report_comments.sql'));
});

test('routes check access per area, notify the people on the report and audit every change',()=>{
  const routes=read('backend/src/report-comments.js');
  assert.match(read('backend/src/app.js'),/registerReportCommentRoutes\(app,\{authenticate,validate,loadGeneratedDocumentAccess,canAccessResearch\}\)/);
  assert.match(routes,/if \(!access\.allowed\) throw fail\(403, 'You cannot open this report\.'\)/);
  assert.match(routes,/report-comment:\$\{created\.id\}:\$\{userId\}/);
  assert.match(routes,/'REPORT_COMMENT_ADDED'/);
  assert.match(routes,/'REPORT_COMMENT_RESOLVED' : 'REPORT_COMMENT_REOPENED'/);
  assert.match(routes,/Only the people working on this report can resolve its comments\./);
});

test('open comments block submission in all three areas', async () => {
  const app=read('backend/src/app.js');
  assert.match(app,/await assertNoOpenReportComments\(client,'assignment',document\.id\)/);
  assert.match(app,/await assertNoOpenReportComments\(client,'research',project\.id\)/);
  assert.match(app,/await assertNoOpenReportComments\(client,'task',updated\.id\)/);
  const client=(n)=>({query:async()=>({rows:[{n}]})});
  await assert.doesNotReject(assertNoOpenReportComments(client(0),'task','x'));
  await assert.rejects(assertNoOpenReportComments(client(2),'task','x'),(error)=>error.statusCode===409&&/Resolve the 2 open review comments/.test(error.message));
  await assert.rejects(assertNoOpenReportComments(client(1),'task','x'),/Resolve the 1 open review comment before/);
});

test('the comments panel is available in the three editors and the assignment reader',()=>{
  assert.match(read('src/modules/assignments/components/TaskSectionWorkspace.tsx'),/<ReportCommentsPanel[\s\S]{0,80}area=\{props\.versionCompare\.area\}/);
  // Research reports use the shared frame, which passes the report's own area to the panel.
  assert.match(read('src/modules/research/components/LiveResearchReport.tsx'),/versionCompare=\{\{ area: "research", id: projectId \}\}/);
  assert.match(read('src/modules/assignments/components/AssignmentReportReader.tsx'),/<ReportCommentsPanel[\s\S]{0,40}area="assignment"/);
  const panel=read('src/modules/report-editor/ReportCommentsPanel.tsx');
  assert.match(panel,/Use selected text/);
  assert.match(panel,/Open comments must be resolved before the report is submitted\./);
});
