import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
import { protectedRawUploadPaths } from '../src/protected-upload-body.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('instruments belong to a research project and keep every file version',()=>{
  const sql=read('backend/migrations/20261203_01_research_instruments.sql');
  assert.match(sql,/CHECK\(status IN\('Draft','Approved for use','In the field','Closed'\)\)/);
  assert.match(sql,/UNIQUE\(instrument_id, version_number\)/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261203_01_research_instruments.sql'));
  // Uploads are authenticated before the body is read.
  assert.ok(protectedRawUploadPaths.includes('/api/research/:id/instruments/:instrumentId/versions'));
});

test('only a research manager approves; fieldwork needs an approved instrument with a file',()=>{
  const routes=read('backend/src/research-instruments-routes.js');
  assert.match(read('backend/src/app.js'),/registerResearchInstrumentRoutes\(app,\{validate,canAccessResearch,canEditResearch,canManageResearch\}\)/);
  assert.match(routes,/Only a research manager can approve an instrument for use\./);
  assert.match(routes,/Upload the instrument file before it is approved\./);
  assert.match(routes,/An instrument goes into the field only after it is approved for use\./);
  assert.match(routes,/This instrument is already in use\. Close it and add a new instrument for a revised version\./);
  // A new file after approval needs approving again.
  assert.match(routes,/if \(instrument\.status === 'Approved for use'\) await client\.query\("UPDATE research_instruments SET status='Draft'/);
  assert.match(routes,/validateDocumentUpload\(req\.body, fileName, req\.headers\['x-file-type'\]\)/);
});

test('the Evidence tab shows the instruments panel without browser prompt boxes',()=>{
  assert.match(read('src/modules/research/components/ResearchEvidencePanel.tsx'),/<ResearchInstrumentsPanel projectId=\{selectedResearch\.id\} \/>/);
  const panel=read('src/modules/research/components/ResearchInstrumentsPanel.tsx');
  assert.doesNotMatch(panel,/window\.prompt/);
  assert.match(panel,/Responses collected so far/);
});
