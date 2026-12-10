import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  decideDocumentReview,
  decisionFromBody,
  submitBlockedReason,
  submitDocumentForReview,
  validReviewDueDate,
  archiveDocument,
  restoreDocument,
  DocumentReviewError,
} from '../src/document-review/workflow.js'
import {
  documentNotice,
  formatReviewDay,
  notifyDocument,
  syncDocumentReviewReminders,
  DOCUMENT_EVENTS,
} from '../src/document-review/notifications.js'

const root = fs.existsSync('backend/src') ? '.' : '..'
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

// A stand-in for a pg client: it holds one document and records every query.
function fakeClient(document, { improvement = null, users = { owner: 'Asha Owner', reviewer: 'Brian Reviewer', manager: 'Carol Manager' } } = {}) {
  const state = { item: { ...document }, queries: [], notifications: [], history: [], closed: [] }
  const client = {
    state,
    async query(sql, params = []) {
      state.queries.push({ sql, params })
      if (/^SELECT \* FROM knowledge_items WHERE id=\$1 FOR UPDATE/.test(sql)) return { rows: state.item ? [{ ...state.item }] : [] }
      if (/^SELECT name FROM users/.test(sql)) return { rows: [{ name: users[params[0]] || '' }] }
      if (/FROM document_improvement_assignments/.test(sql)) return { rows: improvement ? [improvement] : [] }
      if (/^\s*UPDATE knowledge_items SET status='Pending Approval'/.test(sql)) {
        state.item = { ...state.item, status: 'Pending Approval', review_due_date: params[1] || '2026-12-16' }
        return { rows: [{ ...state.item }] }
      }
      if (/^\s*UPDATE knowledge_items SET status=\$1/.test(sql)) {
        state.item = { ...state.item, status: params[0], rejection_reason: params[4] }
        return { rows: [{ ...state.item }] }
      }
      if (/^UPDATE knowledge_items SET status='(Archived|Draft)'/.test(sql)) {
        state.item = { ...state.item, status: sql.includes("'Archived'") ? 'Archived' : 'Draft', is_archived: sql.includes("'Archived'") }
        return { rows: [{ ...state.item }] }
      }
      if (/INSERT INTO document_reviews/.test(sql)) { state.history.push(params[3]); return { rows: [] } }
      if (/INSERT INTO notifications/.test(sql)) {
        state.notifications.push({ userId: params[0], title: params[1], body: params[2], action: params[4], eventKey: params[5] })
        return { rows: [{ id: `n${state.notifications.length}` }] }
      }
      if (/^\s*UPDATE notifications SET read_at/.test(sql)) { state.closed.push({ userId: params[0], categories: params[2], reason: params[3] }); return { rows: [] } }
      return { rows: [] }
    },
  }
  return client
}
const audited = []
const audit = async (_client, userId, action) => { audited.push({ userId, action }) }
const pending = { id: 'doc-1', title: 'Budget policy', created_by: 'owner', reviewer_id: 'reviewer', status: 'Pending Approval', current_version: 2 }
const reviewer = { id: 'reviewer' }
const owner = { id: 'owner' }

const expectReviewError = async (promise, statusCode, pattern) => {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof DocumentReviewError, `expected a DocumentReviewError, got ${error}`)
    assert.equal(error.statusCode, statusCode)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
}

test('older clients that send approved:false get "request changes", not a final rejection', () => {
  assert.equal(decisionFromBody({ approved: true }), 'approve')
  assert.equal(decisionFromBody({ approved: false }), 'changes')
  assert.equal(decisionFromBody({ decision: 'reject' }), 'reject')
  assert.equal(decisionFromBody({ decision: 'publish' }), null)
  assert.equal(decisionFromBody({}), null)
})

test('only drafts and documents sent back for changes can be submitted', () => {
  assert.equal(submitBlockedReason('Draft'), null)
  assert.equal(submitBlockedReason('Changes Requested'), null)
  assert.match(submitBlockedReason('Pending Approval'), /already waiting/)
  assert.match(submitBlockedReason('Published'), /already published/)
  assert.match(submitBlockedReason('Rejected'), /cannot be resubmitted/)
  assert.match(submitBlockedReason('Archived'), /Restore/)
})

test('a review due date must be a real date from today onwards', () => {
  const now = new Date('2026-12-09T09:00:00Z')
  assert.equal(validReviewDueDate('2026-12-20', now), '2026-12-20')
  assert.equal(validReviewDueDate('2026-12-09', now), '2026-12-09')
  assert.equal(validReviewDueDate('2026-12-01', now), null)
  assert.equal(validReviewDueDate('2026-02-30', now), null)
  assert.equal(validReviewDueDate('next week', now), null)
})

test('submitting tells the reviewer, with the due date and who submitted it', async () => {
  const client = fakeClient({ ...pending, status: 'Draft' })
  const row = await submitDocumentForReview(client, { user: owner, knowledgeId: 'doc-1', canManage: false, reviewDueDate: null, audit })
  assert.equal(row.status, 'Pending Approval')
  assert.deepEqual(client.state.history, ['SUBMITTED'])
  assert.equal(client.state.notifications.length, 1)
  const [notice] = client.state.notifications
  assert.equal(notice.userId, 'reviewer')
  assert.equal(notice.title, 'Document awaiting review')
  assert.equal(notice.body, 'Asha Owner submitted “Budget policy” for your review. Due 16 Dec 2026.')
})

test('resubmitting after changes is recorded as such and closes the owner\'s "returned" notice', async () => {
  const client = fakeClient({ ...pending, status: 'Changes Requested' })
  await submitDocumentForReview(client, { user: owner, knowledgeId: 'doc-1', canManage: false, audit })
  assert.deepEqual(client.state.history, ['RESUBMITTED'])
  assert.match(client.state.notifications[0].body, /resubmitted “Budget policy” after making the changes/)
  assert.deepEqual(client.state.closed, [{ userId: 'owner', categories: ['Action'], reason: 'Resubmitted for review' }])
})

test('a published, rejected or pending document cannot be submitted again, and nothing is sent', async () => {
  for (const status of ['Published', 'Rejected', 'Pending Approval', 'Archived']) {
    const client = fakeClient({ ...pending, status })
    await expectReviewError(submitDocumentForReview(client, { user: owner, knowledgeId: 'doc-1', canManage: false, audit }), 409)
    assert.equal(client.state.notifications.length, 0)
  }
  const strangers = fakeClient({ ...pending, status: 'Draft' })
  await expectReviewError(submitDocumentForReview(strangers, { user: { id: 'someone' }, knowledgeId: 'doc-1', canManage: false, audit }), 404)
})

test('a decision is only accepted while the document waits for review, from its reviewer', async () => {
  await expectReviewError(decideDocumentReview(fakeClient({ ...pending, status: 'Draft' }), { user: reviewer, knowledgeId: 'doc-1', decision: 'approve', audit }), 409, /waiting for review/)
  await expectReviewError(decideDocumentReview(fakeClient({ ...pending, status: 'Published' }), { user: reviewer, knowledgeId: 'doc-1', decision: 'reject', comments: 'x', audit }), 409)
  await expectReviewError(decideDocumentReview(fakeClient(pending), { user: { id: 'manager' }, knowledgeId: 'doc-1', decision: 'approve', audit }), 403)
  await expectReviewError(decideDocumentReview(fakeClient({ ...pending, reviewer_id: 'owner' }), { user: owner, knowledgeId: 'doc-1', decision: 'approve', audit }), 403, /own/)
  await expectReviewError(decideDocumentReview(fakeClient({ ...pending, current_version: 0 }), { user: reviewer, knowledgeId: 'doc-1', decision: 'approve', audit }), 400, /Upload/)
  await expectReviewError(decideDocumentReview(fakeClient(pending), { user: reviewer, knowledgeId: 'doc-1', decision: 'changes', comments: '  ', audit }), 400, /corrected/)
  await expectReviewError(decideDocumentReview(fakeClient(pending), { user: reviewer, knowledgeId: 'doc-1', decision: 'reject', comments: '', audit }), 400, /why/)
  await expectReviewError(decideDocumentReview(fakeClient(pending), { user: reviewer, knowledgeId: 'doc-1', decision: 'publish', audit }), 400)
})

test('a submitted improvement keeps control of its version', async () => {
  const client = fakeClient(pending, { improvement: { status: 'Submitted' } })
  await expectReviewError(decideDocumentReview(client, { user: reviewer, knowledgeId: 'doc-1', decision: 'changes', comments: 'Fix the table', audit }), 409, /improvement/)
  const open = fakeClient(pending, { improvement: { status: 'In Progress' } })
  await expectReviewError(decideDocumentReview(open, { user: reviewer, knowledgeId: 'doc-1', decision: 'approve', audit }), 409, /improvement/)
})

test('each decision notifies the owner in plain words and closes the reviewer\'s review notices', async () => {
  const cases = [
    ['approve', '', 'Published', 'APPROVED', 'Document approved', 'Brian Reviewer approved “Budget policy”. It is now published in the Document Repository.'],
    ['changes', 'Update the 2025 figures.', 'Changes Requested', 'CHANGES_REQUESTED', 'Document returned for correction', 'Brian Reviewer sent “Budget policy” back for changes: Update the 2025 figures. Make the changes, then submit it again.'],
    ['reject', 'This duplicates the 2024 policy.', 'Rejected', 'REJECTED', 'Document rejected', 'Brian Reviewer rejected “Budget policy”: This duplicates the 2024 policy. It will not be published.'],
  ]
  for (const [decision, comments, status, history, title, body] of cases) {
    const client = fakeClient(pending)
    let published = null
    const row = await decideDocumentReview(client, { user: reviewer, knowledgeId: 'doc-1', decision, comments, audit, onPublished: async (_c, r) => { published = r } })
    assert.equal(row.status, status)
    assert.deepEqual(client.state.history, [history])
    assert.deepEqual(client.state.notifications.map(n => [n.userId, n.title, n.body]), [['owner', title, body]])
    assert.deepEqual(client.state.closed, [{ userId: 'reviewer', categories: ['Review', 'Reminder'], reason: 'Review decision recorded' }])
    assert.equal(Boolean(published), decision === 'approve')
  }
})

test('archiving and restoring tell the owner, but nobody is told about their own action', async () => {
  const archived = fakeClient({ ...pending, status: 'Published' })
  await archiveDocument(archived, { user: { id: 'manager' }, knowledgeId: 'doc-1', audit })
  assert.deepEqual(archived.state.notifications.map(n => n.title), ['Document archived'])
  const restored = fakeClient({ ...pending, status: 'Archived', is_archived: true })
  await restoreDocument(restored, { user: { id: 'manager' }, knowledgeId: 'doc-1', audit })
  assert.deepEqual(restored.state.notifications.map(n => n.title), ['Document restored'])
  const own = fakeClient({ ...pending, status: 'Published' })
  await archiveDocument(own, { user: owner, knowledgeId: 'doc-1', audit })
  assert.equal(own.state.notifications.length, 0)
  await expectReviewError(restoreDocument(fakeClient({ ...pending, status: 'Draft' }), { user: { id: 'manager' }, knowledgeId: 'doc-1', audit }), 409)
})

test('notifications are not sent to the person who caused them', async () => {
  const client = fakeClient(pending)
  const id = await notifyDocument(client, { userId: 'owner', actorId: 'owner', event: 'approved', item: pending, actorName: 'Asha Owner' })
  assert.equal(id, null)
  assert.equal(client.state.notifications.length, 0)
})

test('reminders are written once per review, due date and stage', async () => {
  const client = fakeClient(pending)
  const query = client.query
  client.query = async (sql, params) => {
    if (/FROM knowledge_items k\s+WHERE k\.reviewer_id=\$1/.test(sql)) {
      return { rows: [
        { id: 'doc-1', title: 'Budget policy', review_due_date: '2026-12-10', stage: 'soon' },
        { id: 'doc-2', title: 'Leave guide', review_due_date: '2026-12-01', stage: 'overdue' },
      ] }
    }
    return query(sql, params)
  }
  assert.equal(await syncDocumentReviewReminders(client, 'reviewer'), 2)
  assert.deepEqual(client.state.notifications.map(n => [n.title, n.body, n.eventKey]), [
    ['Document review due soon', 'Your review of “Budget policy” is due 10 Dec 2026.', 'document-review-due:doc-1:10-Dec-2026:soon'],
    ['Document review overdue', 'Your review of “Leave guide” was due 1 Dec 2026. Record a decision or ask a manager to reassign it.', 'document-review-due:doc-2:1-Dec-2026:overdue'],
  ])
  const insert = client.state.queries.find(q => /INSERT INTO notifications/.test(q.sql) && /event_key/.test(q.sql))
  assert.match(insert.sql, /ON CONFLICT\(user_id,event_key\) WHERE event_key IS NOT NULL DO NOTHING/)
})

test('every document notification title files into the right notification folder', () => {
  const migration = read('backend/migrations/039_task_request_notification_review_category.sql')
  const sample = { title: 'Budget policy', actorName: 'A', reviewerName: 'B', comments: 'c', dueDate: '2026-12-16' }
  const review = ['submitted', 'resubmitted', 'assigned'], action = ['changesRequested'], reminder = ['dueSoon', 'overdue']
  for (const event of Object.keys(DOCUMENT_EVENTS)) {
    const { title } = documentNotice(event, sample)
    if (review.includes(event) || action.includes(event)) assert.ok(migration.includes(`'${title}'`), `${title} is not in the category list`)
    if (reminder.includes(event)) assert.match(title, /(review due soon|review overdue)$/)
  }
  assert.equal(formatReviewDay('2026-12-16'), '16 Dec 2026')
  assert.equal(formatReviewDay(new Date(2026, 0, 5)), '5 Jan 2026')
})

test('every review route goes through the shared workflow', () => {
  const app = read('backend/src/app.js')
  assert.doesNotMatch(app, /documentWorkflow/)
  assert.match(app, /app\.post\('\/api\/document-reviews\/:id\/submit'[^\n]*documentSubmitHandler\)/)
  assert.match(app, /app\.post\('\/api\/document-reviews\/:id\/decision'[^\n]*documentDecisionHandler\(\)\)/)
  assert.match(app, /app\.patch\('\/api\/knowledge\/:id\/approve'[^\n]*documentDecisionHandler\(\)\)/)
  assert.match(app, /app\.post\('\/api\/documents\/:id\/submit',authenticate,documentSubmitHandler\)/)
  assert.match(app, /app\.post\('\/api\/documents\/:id\/approve',authenticate,documentDecisionHandler\('approve'\)\)/)
  assert.match(app, /app\.post\('\/api\/documents\/:id\/reject',authenticate,documentDecisionHandler\('reject'\)\)/)
  assert.match(app, /app\.patch\('\/api\/knowledge\/:id\/status'[\s\S]{0,600}documentSubmitHandler\(req,res,next\)[\s\S]{0,400}documentDecisionHandler\(\)\(req,res,next\)/)
  assert.match(app, /archiveDocument\(client/)
  assert.match(app, /restoreDocument\(client/)
  assert.match(app, /notifyReviewerChange\(client,\{user:req\.user,item,previousReviewerId:current\.reviewer_id/)
  assert.match(app, /await syncDocumentReviewReminders\(client,req\.user\.id\)/)
})

test('no back-end text carries garbled quotes or dashes (they reached people\'s email)', () => {
  const garbled = /Ã¢â‚¬|â€[œ\u009d”™]/
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : /\.(js|sql)$/.test(entry.name) ? [path.join(dir, entry.name)] : [])
  const offenders = walk('backend/src').filter(file => garbled.test(read(file)))
  assert.deepEqual(offenders, [])
})

test('the migration adds the new state and due date, and is pinned in the production plan', () => {
  const migration = read('backend/migrations/20261209_05_document_review_workflow.sql')
  assert.match(migration, /'Changes Requested'/)
  assert.match(migration, /ADD COLUMN IF NOT EXISTS review_due_date DATE/)
  assert.match(migration, /'CHANGES_REQUESTED'/)
  assert.doesNotMatch(migration, /UPDATE document_reviews/, 'review history is an audit record and is never rewritten')
  assert.match(read('backend/src/production-migration-plan.js'), /\['20261209_05_document_review_workflow\.sql', '[0-9A-F]{64}'\]/)
})
