import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('requests are logged on the requester\'s behalf with a yearly reference and linked to proposals',()=>{
  const sql=read('backend/migrations/20261202_04_research_requests.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS research_requests\(/);
  assert.match(sql,/received_via VARCHAR\(20\) NOT NULL DEFAULT 'Letter' CHECK\(received_via IN\('Letter','Email','Phone','Meeting','Other'\)\)/);
  assert.match(sql,/ALTER TABLE research_proposals ADD COLUMN IF NOT EXISTS request_id UUID REFERENCES research_requests\(id\)/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_04_research_requests.sql'));
  const routes=read('backend/src/research-requests-routes.js');
  assert.match(routes,/const reference = `RRQ-\$\{year\}-\$\{String\(next\)\.padStart\(4, '0'\)\}`/);
  assert.match(routes,/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
});

test('only Deputy Directors, Directors and System Admins triage; declining needs a reason; accepting creates a draft proposal',()=>{
  const routes=read('backend/src/research-requests-routes.js');
  assert.match(read('backend/src/app.js'),/registerResearchRequestRoutes\(app,\{validate\}\)/);
  assert.match(routes,/export const TRIAGE_ROLES = \['System Admin', 'Director', 'Deputy Director'\]/);
  assert.match(routes,/Give the reason for declining, so it can be explained to the requester\./);
  assert.match(routes,/INSERT INTO research_proposals\(title,research_question,justification,expected_end,proposer_id,request_id\)/);
  assert.match(routes,/Choose an active Researcher or Assistant Director to prepare the proposal\./);
  assert.match(routes,/'RESEARCH_REQUEST_ACCEPTED'/);
  assert.match(routes,/'RESEARCH_REQUEST_DECLINED'/);
  // Dates come from the database as text so they cannot shift by a day.
  assert.match(routes,/to_char\(received_on,'YYYY-MM-DD'\) received_day FROM research_requests WHERE id=\$1 FOR UPDATE/);
});

test('the Research Workspace has a Requests tab with a triage count',()=>{
  const entry=read('src/modules/research/ResearchWorkspaceEntry.tsx');
  assert.match(entry,/type ResearchWorkspaceMode = "Workspace" \| "Imported" \| "Proposals" \| "Requests"[ |";A-Za-z]*;/);
  assert.match(entry,/<ResearchRequests onCount=\{setRequestsWaiting\} onOpenProposals=\{\(\) => changeMode\("Proposals"\)\} \/>/);
  const ui=read('src/modules/research/ResearchRequests.tsx');
  assert.match(ui,/Log a request/);
  assert.match(ui,/Accept and create proposal/);
});
