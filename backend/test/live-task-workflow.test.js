import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

// Task 10: a task report kept as a live document goes through the existing submit and review
// routes. Submit reads the stored document (not the browser's copy), locks it and takes the
// submit snapshot in one transaction; approving takes an approve snapshot.
test('task report workflow on a live document', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  let appPool
  let server
  try {
    const { default: app } = await import('../src/app.js')
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    const service = await import('../src/live-documents/document-service.js')

    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => {
      server.once('listening', resolve)
      server.once('error', reject)
    })
    const base = `http://127.0.0.1:${server.address().port}`
    const tokenFor = async (user) => {
      const { rows } = await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [user.id])
      return createToken(rows[0])
    }
    const call = async (method, url, { token, body } = {}) => {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: response.status, data: await response.json().catch(() => null) }
    }
    const setup = async ({ live = true } = {}) => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      await db.pool.query("UPDATE assignment_tasks SET status='In Progress' WHERE id=$1", [taskId])
      const tokens = { owner: await tokenFor(users.owner), reviewer: await tokenFor(users.reviewer) }
      const document = live ? await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId) : null
      const task = async () => (await db.pool.query('SELECT * FROM assignment_tasks WHERE id=$1', [taskId])).rows[0]
      const submit = async (blankContent) =>
        call('PATCH', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution`, {
          token: tokens.owner,
          body: {
            contributionTitle: 'Test task - Task Report',
            reportMode: 'blank',
            blankContent,
            contributionStatus: 'Ready for Integration',
            expectedContributionUpdatedAt: (await task()).contribution_updated_at,
          },
        })
      const review = (decision, comments = '') =>
        call('POST', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution-review`, {
          token: tokens.reviewer,
          body: { decision, comments },
        })
      return { users, tokens, assignmentId, taskId, document, task, submit, review }
    }
    const write = async (documentId, json, userId) =>
      service.storeDocumentState(documentId, editedState(await storedState(db.pool, documentId), json), [userId])
    const snapshots = async (documentId) =>
      (await db.pool.query('SELECT reason, html FROM document_snapshots WHERE document_id=$1 ORDER BY number', [documentId])).rows
    const locked = async (documentId) => (await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])).rows[0].locked

    await t.test('submit uses the stored document, locks it and takes the submit snapshot', async () => {
      const { users, document, task, submit } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'stored findings text')), users.owner.id)
      const response = await submit('<p>an out of date copy from the browser</p>')
      assert.equal(response.status, 200, JSON.stringify(response.data))
      const row = await task()
      assert.equal(row.contribution_status, 'Ready for Integration')
      assert.match(row.blank_content, /stored findings text/)
      assert.doesNotMatch(row.blank_content, /out of date copy/)
      assert.match(row.contribution_report_html, /stored findings text/, 'the reviewer preview and PDF read this')
      const version = (await db.pool.query('SELECT html_snapshot FROM task_report_versions WHERE task_id=$1', [row.id])).rows[0]
      assert.match(version.html_snapshot, /stored findings text/)
      assert.equal(await locked(document.id), true)
      const taken = await snapshots(document.id)
      assert.deepEqual(taken.map((snapshot) => snapshot.reason), ['submit'])
      assert.match(taken[0].html, /stored findings text/)
    })

    await t.test('an empty document is not submitted, and nothing is locked', async () => {
      const { document, task, submit } = await setup()
      const response = await submit('<p>browser text that is not in the document</p>')
      assert.equal(response.status, 409)
      assert.equal((await task()).contribution_status, 'Draft')
      assert.equal(await locked(document.id), false)
      assert.deepEqual(await snapshots(document.id), [])
    })

    await t.test('changes requested unlocks the document; approving takes an approve snapshot', async () => {
      const { users, document, submit, review } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'first submission')), users.owner.id)
      assert.equal((await submit('<p>x</p>')).status, 200)
      assert.equal((await review('Changes Requested', 'Add the method.')).status, 200)
      assert.equal(await locked(document.id), false)

      await write(document.id, doc(section(null, 'Findings', 'second submission with the method')), users.owner.id)
      assert.equal((await submit('<p>x</p>')).status, 200)
      assert.equal((await review('Approved')).status, 200)
      assert.equal(await locked(document.id), true)
      const taken = await snapshots(document.id)
      assert.deepEqual(taken.map((snapshot) => snapshot.reason), ['submit', 'submit', 'approve'])
      assert.match(taken.at(-1).html, /second submission with the method/)
    })

    await t.test('the preview panel submits with no text of its own: the document provides it', async () => {
      const { users, document, task, submit } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'text only the document has')), users.owner.id)
      assert.equal((await submit('')).status, 200)
      assert.match((await task()).blank_content, /text only the document has/)
    })

    await t.test('the preview shows the stored document, not the browser copy', async () => {
      const { users, tokens, assignmentId, taskId, document } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'previewed from the document')), users.owner.id)
      const preview = await call('POST', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution-preview`, {
        token: tokens.owner,
        body: { contributionTitle: 'the whole report pasted into the title', reportMode: 'structured' },
      })
      assert.equal(preview.status, 200, JSON.stringify(preview.data))
      assert.match(preview.data.html, /previewed from the document/)
      assert.doesNotMatch(preview.data.title, /pasted into the title/)
    })

    await t.test('a task without a live document submits the browser copy as before', async () => {
      const { task, submit } = await setup({ live: false })
      assert.equal((await submit('<p>classic editor text</p>')).status, 200)
      assert.match((await task()).blank_content, /classic editor text/)
    })
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
