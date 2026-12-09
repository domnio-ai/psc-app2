import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('one department-wide reference library, and the references each report cites',()=>{
  const sql=read('backend/migrations/20261202_06_reference_library.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS reference_library\(/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS report_citations\(/);
  assert.match(sql,/UNIQUE\(area, record_id, reference_id\)/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_06_reference_library.sql'));
});

test('adding a source that already exists returns it instead of a duplicate; links must be web addresses',()=>{
  const routes=read('backend/src/reference-library-routes.js');
  assert.match(read('backend/src/app.js'),/registerReferenceLibraryRoutes\(app,\{validate,loadGeneratedDocumentAccess,canAccessResearch\}\)/);
  assert.match(routes,/WHERE lower\(r\.title\)=lower\(\$1\) AND lower\(r\.author\)=lower\(\$2\) LIMIT 1/);
  assert.match(routes,/Links must start with http:\/\/ or https:\/\//);
  // Citations use the same access checks as the report itself.
  assert.match(routes,/reportRecordAccess\(req\.user, area, id, \{loadGeneratedDocumentAccess, canAccessResearch\}\)/);
});

test('the editors cite "(Author, Year)" at the cursor and insert a formatted bibliography',()=>{
  const dialog=read('src/modules/report-editor/ReferencesDialog.tsx');
  assert.match(dialog,/return `\(\$\{lead\}, \$\{yearOf\(ref\)\}\)`;/);
  assert.match(dialog,/<h3>References<\/h3><ol>/);
  assert.match(dialog,/<option>APA<\/option><option>Harvard<\/option><option>Chicago<\/option>/);
  const editor=read('src/modules/report-editor/App2LexicalReportEditor.tsx');
  assert.match(editor,/insertHTML: \(html\) => \{/);
  assert.match(editor,/sanitizeReportHtmlForEditor\(html\)/);
  assert.match(read('src/modules/assignments/components/TaskSectionWorkspace.tsx'),/<ReferencesDialog[\s\S]{0,60}area=\{props\.versionCompare\.area\}/);
  assert.match(read('src/modules/research/components/LiveResearchReport.tsx'),/versionCompare=\{\{ area: "research", id: projectId \}\}/);
});
