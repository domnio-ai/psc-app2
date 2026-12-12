import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('targets are per year and directorate; assignments and research link to them',()=>{
  const sql=read('backend/migrations/20261202_05_work_plan_targets.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS work_plan_targets\(/);
  assert.match(sql,/UNIQUE\(plan_year, code\)/);
  assert.match(sql,/entity_type VARCHAR\(20\) NOT NULL CHECK\(entity_type IN\('assignment','research'\)\)/);
  assert.match(sql,/UNIQUE\(target_id, entity_type, entity_id\)/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261202_05_work_plan_targets.sql'));
});

test('progress counts only linked work that is completed',()=>{
  const routes=read('backend/src/work-plan-routes.js');
  assert.match(routes,/COUNT\(l\.id\) FILTER \(WHERE \(l\.entity_type='assignment' AND a\.status='Completed'\) OR \(l\.entity_type='research' AND r\.status IN\('Completed','Archived'\)\)\)::int completed/);
  assert.match(routes,/const code = `WP-\$\{v\.planYear\}-\$\{String\(next\)\.padStart\(2, '0'\)\}`/);
});

test('Directors, Deputy Directors and System Admins set targets; managers link work; everything is audited',()=>{
  const routes=read('backend/src/work-plan-routes.js');
  assert.match(read('backend/src/app.js'),/registerWorkPlanRoutes\(app,\{validate\}\)/);
  assert.match(routes,/export const WORK_PLAN_EDITORS = \['System Admin', 'Director', 'Deputy Director'\]/);
  assert.match(routes,/Only a Director, Deputy Director or System Admin can set work plan targets\./);
  assert.match(routes,/Only managers can link work to the work plan\./);
  for (const action of ['WORK_PLAN_TARGET_CREATED','WORK_PLAN_TARGET_UPDATED','WORK_PLAN_LINK_ADDED','WORK_PLAN_LINK_REMOVED']) assert.match(routes,new RegExp(`'${action}'`));
});

test('Reports & Analytics has a Work plan & recommendations tab',()=>{
  const module=read('src/modules/reports/ReportsModule.tsx');
  assert.match(module,/\{id:"Work plan",label:"Work plan & recommendations"\}/);
  assert.match(module,/intelligenceTab==="Work plan"\?<div className="ra-workplan"><WorkPlanTargets directorates=\{directorates\}\/>/);
  assert.match(read('src/modules/reports/WorkPlanTargets.tsx'),/return done \+ 0\.1 >= elapsed \? "On track" : "Behind";/);
});
