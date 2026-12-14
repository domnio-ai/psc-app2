import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');

test('recommendations are stored with a named PSC officer as owner and a status history',()=>{
  const sql=read('backend/migrations/20261202_01_report_recommendations.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS report_recommendations\(/);
  assert.match(sql,/owner_id UUID NOT NULL REFERENCES users\(id\)/);
  assert.match(sql,/CHECK\(status IN\('Not started','In progress','Implemented','Not accepted'\)\)/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS report_recommendation_updates\(/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_01_report_recommendations.sql'),'migration is in the production plan');
});

test('only managers add recommendations; owners record progress; wording, owner and due date stay with managers',()=>{
  const routes=read('backend/src/reports/recommendation-routes.js');
  assert.match(read('backend/src/app.js'),/registerRecommendationRoutes\(app,\{validate\}\)/);
  assert.match(routes,/Only managers can add recommendations to the register\./);
  assert.match(routes,/export const canRecordRecommendationProgress=\(user,row\)=>row\.owner_id===user\.id\|\|canEditRecommendationDetails\(user,row\)/);
  assert.match(routes,/Only the person who added it or a manager can change the owner, due date or wording\./);
  assert.match(routes,/Record the evidence of implementation before marking it implemented\./);
  assert.match(routes,/app\.get\('\/api\/recommendations\/owners',authenticate/);
});

test('owners are notified once, every change is audited, and overdue is computed on Nairobi dates',()=>{
  const routes=read('backend/src/reports/recommendation-routes.js');
  assert.match(routes,/`recommendation-owner:\$\{row\.id\}:\$\{row\.owner_id\}`/);
  assert.match(routes,/ON CONFLICT\(user_id,event_key\) WHERE event_key IS NOT NULL DO NOTHING/);
  assert.match(routes,/'RECOMMENDATION_CREATED'/);
  assert.match(routes,/'RECOMMENDATION_UPDATED'/);
  assert.match(routes,/now\(\) AT TIME ZONE 'Africa\/Nairobi'/);
});

test('Reports & Analytics no longer has a Work plan & recommendations tab',()=>{
  const module=read('src/modules/reports/ReportsModule.tsx');
  assert.doesNotMatch(module,/Work plan/);
  assert.doesNotMatch(module,/RecommendationTracker/);
});
