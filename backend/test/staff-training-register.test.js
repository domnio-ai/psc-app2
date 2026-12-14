import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationSources } from '../src/production-migration-plan.js';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');

test('training entries belong to a person and can carry an expiry date',()=>{
  const sql=read('backend/migrations/20261203_03_staff_training.sql');
  assert.match(sql,/CREATE TABLE IF NOT EXISTS staff_training\(/);
  assert.match(sql,/CHECK\(expires_on IS NULL OR completed_on IS NULL OR expires_on >= completed_on\)/);
  assert.ok(migrationSources.some(({id})=>id==='migration:20261203_03_staff_training.sql'));
});

test('expiry is judged on Nairobi dates, with a 90-day warning; expired entries come first',()=>{
  const routes=read('backend/src/staff-training-routes.js');
  assert.match(routes,/WHEN t\.expires_on < \(now\(\) AT TIME ZONE 'Africa\/Nairobi'\)::date THEN 'Expired'/);
  assert.match(routes,/WHEN t\.expires_on <= \(now\(\) AT TIME ZONE 'Africa\/Nairobi'\)::date \+ 90 THEN 'Expiring soon'/);
});

test('staff record their own training; managers record it for their reporting line',()=>{
  const routes=read('backend/src/staff-training-routes.js');
  assert.match(read('backend/src/app.js'),/registerStaffTrainingRoutes\(app,\{validate\}\)/);
  assert.match(routes,/const canRecordFor = async \(user, targetId\) => targetId === user\.id \|\| isOrganisationScopeRole\(user\.role\) \|\| await canManageUser\(user, targetId\)/);
  assert.match(routes,/You can record training for yourself and for people in your reporting line\./);
  for (const action of ['STAFF_TRAINING_RECORDED','STAFF_TRAINING_UPDATED','STAFF_TRAINING_REMOVED']) assert.match(routes,new RegExp(`'${action}'`));
});

test('Team & Users has a Training tab',()=>{
  const app=read('src/App.tsx');
  assert.match(app,/\["Training", "Training", null\],/);
  assert.match(app,/<StaffTrainingRegister currentUserId=\{user\.id\} \/>/);
});
