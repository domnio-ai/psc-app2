import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const backend = fs.readFileSync('backend/src/app.js', 'utf8');
const ui = fs.readFileSync('src/modules/tasks/TasksWorkspaceEntry.tsx', 'utf8');

test('new direct Task creation requires start and due dates at the backend', () => {
  assert.match(backend, /const assignmentTaskBaseSchema=z\.object\(\{/);
  assert.match(backend, /const assignmentTaskSchema=assignmentTaskBaseSchema\.superRefine\(governedDatePair\)/);
  const creation = backend.slice(backend.indexOf('const assignmentTaskCreationSchema='), backend.indexOf('}).superRefine(governedDatePair)', backend.indexOf('const assignmentTaskCreationSchema=')));
  assert.match(creation, /startDate:governedDate\.unwrap\(\)/);
  assert.match(creation, /dueDate:governedDate\.unwrap\(\)/);
  assert.match(backend, /app\.post\('\/api\/assignments\/:id\/tasks',authenticate,validate\(assignmentTaskCreationSchema\)/);
});

test('new Task creation requires its brief and an owner at the backend', () => {
  const creation = backend.slice(backend.indexOf('const assignmentTaskCreationSchema='), backend.indexOf('}).superRefine(governedDatePair)', backend.indexOf('const assignmentTaskCreationSchema=')));
  assert.match(creation, /taskPurpose:z\.string\([^)]*\)\.trim\(\)\.min\(10/);
  assert.match(creation, /description:z\.string\([^)]*\)\.trim\(\)\.min\(10/);
  assert.match(creation, /ownerId:z\.string\([^)]*\)\.uuid\(/);
});

test('new Assignment creation requires brief, objective, output, lead and dates unless registering external work', () => {
  const start = backend.indexOf('const assignmentCreationSchema=');
  const creation = backend.slice(start, backend.indexOf('const assignmentTaskBaseSchema=', start));
  assert.match(creation, /if\(value\.completedExternally\)return/);
  for (const field of ['description', 'objective', 'expectedOutput', 'leadId', 'startDate', 'dueDate']) {
    assert.match(creation, new RegExp(`'${field}'`), field);
  }
  assert.match(backend, /app\.post\('\/api\/assignments',authenticate,[^\n]*validate\(assignmentCreationSchema\)/);
  assert.match(backend, /app\.post\('\/api\/research\/:id\/assignments',authenticate,validate\(assignmentCreationSchema\)/);
});

test('Task Request approval requires both dates and keeps due date on or after start', () => {
  assert.match(backend, /if\(value\.decision==='Approved'\)\{[\s\S]*if\(!value\.startDate\)[\s\S]*if\(!value\.dueDate\)/);
  assert.match(backend, /Choose a task start date before approval/);
  assert.match(backend, /Choose a task due date before approval/);
  assert.match(backend, /Due date cannot be before the start date\./);
});

test('management direct-assignment form collects a required start and due date', () => {
  assert.match(ui, /const emptyDirectAssignment = \(\) => \(\{[\s\S]*startDate: today\(\),[\s\S]*dueDate: ""/);
  assert.match(ui, /startDate: directAssignDraft\.startDate,[\s\S]*dueDate: directAssignDraft\.dueDate/);
  assert.match(ui, /Start date<input type="date" required min=\{today\(\)\}/);
  assert.match(ui, /Due date<input type="date" required min=\{directAssignDraft\.startDate \|\| today\(\)\}/);
});

test('supervisor approval form requires a valid task start/due date pair', () => {
  assert.match(ui, /Choose a task start date and a due date on or after the start date\./);
  assert.match(ui, /required\s+min=\{today\(\)\}\s+value=\{approvalDraft\.startDate\}/);
  assert.match(ui, /required\s+min=\{approvalDraft\.startDate \|\| today\(\)\}\s+value=\{approvalDraft\.dueDate\}/);
});

test('updating an existing Task retains the backward-compatible schema for legacy records', () => {
  // Edits accept an existing past date unchanged; only a newly entered past date is refused.
  assert.match(backend, /app\.patch\('\/api\/assignments\/:id\/tasks\/:taskId',authenticate,validate\(assignmentTaskUpdateSchema\)/);
  assert.match(backend, /const pastDate=newPastDate\(req\.validated,\{startDate:current\.start_date,dueDate:current\.due_date\}\)/);
  assert.match(backend, /startDate:governedDate\.default\(null\),[\s\S]*dueDate:governedDate\.default\(null\)/);
  assert.match(backend, /const assignmentTaskSchema=assignmentTaskBaseSchema\.superRefine\(governedDatePair\)/);
});
