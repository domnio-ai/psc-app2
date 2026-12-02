import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('budget lines hold planned and actual shillings for research and assignments',()=>{
  const sql=read('backend/migrations/20261203_02_project_budgets.sql');
  assert.match(sql,/entity_type VARCHAR\(20\) NOT NULL CHECK\(entity_type IN\('assignment','research'\)\)/);
  assert.match(sql,/planned_amount NUMERIC\(14,2\) NOT NULL DEFAULT 0 CHECK\(planned_amount >= 0\)/);
  assert.match(sql,/currency CHAR\(3\) NOT NULL DEFAULT 'KES'/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261203_02_project_budgets.sql'));
});

test('anyone who can open the record sees the budget; the lead and managers change it; spent lines are kept',()=>{
  const routes=read('backend/src/budget-routes.js');
  assert.match(read('backend/src/app.js'),/registerBudgetRoutes\(app,\{validate,canAccessAssignment,canAccessResearch\}\)/);
  assert.match(routes,/const canEdit = canView && \(row\.lead_id === user\.id \|\| await canManageAssignment\(user, entityId\)\)/);
  assert.match(routes,/Only the lead or a manager can change this budget\./);
  assert.match(routes,/This line has recorded spending, so it cannot be deleted\. Set the planned amount to 0 instead\./);
  for (const action of ['BUDGET_LINE_ADDED','BUDGET_LINE_UPDATED','BUDGET_LINE_DELETED']) assert.match(routes,new RegExp(`'${action}'`));
});

test('the budget panel appears on the assignment and research overviews',()=>{
  assert.match(read('src/modules/assignments/components/AssignmentOverview.tsx'),/<BudgetPanel entityType="assignment" entityId=\{selectedAssignmentRecord\.id\} \/>/);
  assert.match(read('src/modules/research/overview/ResearchOverviewHome.tsx'),/<BudgetPanel entityType="research" entityId=\{project\.id\} \/>/);
  const panel=read('src/modules/budgets/BudgetPanel.tsx');
  assert.match(panel,/remaining < 0 \? "Over budget" : "Remaining"/);
  assert.match(panel,/Amounts must be numbers of shillings, for example 150000\./);
});
