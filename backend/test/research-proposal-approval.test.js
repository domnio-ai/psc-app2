import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');

test('proposals have their own table, statuses and history, and are in the production plan',()=>{
  const sql=read('backend/migrations/20261202_02_research_proposals.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS research_proposals\(/);
  assert.match(sql,/CHECK\(status IN\('Draft','Submitted','Returned','Approved','Rejected'\)\)/);
  assert.match(sql,/approver_from_line BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS research_proposal_events\(/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_02_research_proposals.sql'));
});

test('Researchers and Assistant Directors propose; the reporting-line Deputy Director decides',()=>{
  const routes=read('backend/src/research-proposals-routes.js');
  assert.match(read('backend/src/app.js'),/registerResearchProposalRoutes\(app,\{validate\}\)/);
  assert.match(routes,/export const PROPOSING_ROLES=\['Researcher','Assistant Director'\]/);
  assert.match(routes,/WHERE line\.depth>0 AND u\.role='Deputy Director' AND u\.active=TRUE ORDER BY line\.depth LIMIT 1/);
  assert.match(routes,/You have no Deputy Director in your reporting line\. Choose the Deputy Director who should decide\./);
  assert.match(routes,/Only the Deputy Director this proposal was submitted to can decide on it\./);
  assert.match(routes,/Complete the \$\{missing\.join\(', '\)\} before submitting\./);
});

test('returning or declining needs a note; approval creates the project in Planning led by the proposer',()=>{
  const routes=read('backend/src/research-proposals-routes.js');
  assert.match(routes,/if\(decision!=='Approve'&&note\.length<5\)/);
  assert.match(routes,/INSERT INTO research_projects\(title,summary,research_question,objectives,methodology,start_date,end_date,lead_id\)/);
  assert.match(routes,/'CREATED_FROM_PROPOSAL'/);
  assert.match(routes,/`RESEARCH_PROPOSAL_\$\{status\.toUpperCase\(\)\}`/);
  assert.match(routes,/proposal-submitted:\$\{current\.id\}/);
  assert.match(routes,/can_open_project:Boolean\(row\.project_id\)/);
});

test('the Research Workspace has a Proposals tab with a decision count',()=>{
  const entry=read('src/modules/research/ResearchWorkspaceEntry.tsx');
  assert.match(entry,/type ResearchWorkspaceMode = "Workspace" \| "Imported" \| "Proposals"[ |";A-Za-z]*;/);
  assert.match(entry,/\{ id: "Proposals", label:/);
  assert.match(entry,/<ResearchProposals token=\{token\} userId=\{userId\}/);
  const ui=read('src/modules/research/ResearchProposals.tsx');
  assert.match(ui,/Approve and create project/);
  assert.match(ui,/Return for changes/);
  assert.match(ui,/It sits outside your team scope/);
});
