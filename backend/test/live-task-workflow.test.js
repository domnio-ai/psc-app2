import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-task-workflow-'))
  process.env.UPLOAD_DIR = uploadDir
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
    const call = async (method, url, { token, body, raw, type } = {}) => {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': raw === undefined ? 'application/json' : type },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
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

    await t.test('a decision reaches everyone who worked on the report, not only the owner', async () => {
      const { users, document, submit, review, taskId } = await setup()
      // The owner and a team member both write; the reviewer then asks for changes.
      await write(document.id, doc(section(null, 'Findings', 'owner text')), users.owner.id)
      await write(document.id, doc(section(null, 'Findings', 'owner text and the member\'s method')), users.member.id)
      assert.equal((await submit('<p>x</p>')).status, 200)
      assert.equal((await review('Changes Requested', 'Add the sample size.')).status, 200)
      const told = (await db.pool.query('SELECT user_id, title FROM notifications WHERE entity_id=$1 AND title ILIKE $2', [taskId, '%changes requested%'])).rows
      const byUser = Object.fromEntries(told.map((row) => [row.user_id, row.title]))
      assert.equal(byUser[users.owner.id], 'Changes requested on task report')
      assert.equal(byUser[users.member.id], 'Changes requested on a task report you worked on')
      assert.equal(byUser[users.reviewer.id], undefined, 'the reviewer made the decision')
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

    await t.test('a preview still opens, from the stored text, when the editor service does not answer', async () => {
      const { users, tokens, assignmentId, taskId, document } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'stored before the editor service stalled')), users.owner.id)
      // A collab server that is connected but never answers a store request.
      const { default: pg } = await import('pg')
      const stalled = new pg.Client({ connectionString: db.url, application_name: 'app2-collab-listen' })
      await stalled.connect()
      try {
        await stalled.query('LISTEN document_flush')
        const preview = await call('POST', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution-preview`, { token: tokens.owner, body: {} })
        assert.equal(preview.status, 200, JSON.stringify(preview.data))
        assert.match(preview.data.html, /stored before the editor service stalled/)
        const report = await call('GET', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution-report`, { token: tokens.reviewer })
        assert.equal(report.status, 200, JSON.stringify(report.data))
        assert.match(report.data.html, /stored before the editor service stalled/)
      } finally {
        await stalled.end()
      }
    })

    await t.test('a submitted report carries its images: the reviewer and the PDF read it outside the editor', async () => {
      const { users, tokens, assignmentId, taskId, document, task, submit } = await setup()
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body for the report')])
      const uploaded = await call('POST', `/api/documents/${document.id}/assets`, { token: tokens.owner, raw: png, type: 'image/png' })
      assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data))
      const otherDocument = '00000000-0000-4000-8000-000000000000'
      const json = doc(section(null, 'Findings', 'text with a figure'))
      json.content[0].content.push(
        { type: 'image', attrs: { src: uploaded.data.url } },
        { type: 'image', attrs: { src: `/api/documents/${otherDocument}/assets/${uploaded.data.id}` } },
      )
      await write(document.id, json, users.owner.id)
      const dataUrl = `data:image/png;base64,${png.toString('base64')}`

      const preview = await call('POST', `/api/assignments/${assignmentId}/tasks/${taskId}/contribution-preview`, { token: tokens.owner, body: {} })
      assert.equal(preview.status, 200, JSON.stringify(preview.data))
      assert.ok(preview.data.html.includes(dataUrl), 'the preview shows the image')

      assert.equal((await submit('')).status, 200)
      const row = await task()
      assert.ok(row.blank_content.includes(dataUrl))
      assert.ok(row.contribution_report_html.includes(dataUrl), 'the reviewer preview and PDF read this')
      assert.doesNotMatch(row.blank_content, new RegExp(`/api/documents/${document.id}/assets/`))
      // Another document's asset is never copied in, even with an id that exists.
      assert.ok(row.blank_content.includes(`/api/documents/${otherDocument}/assets/${uploaded.data.id}`))
    })

    await t.test('edits stored after the submit locked the document do not change it', async () => {
      const { users, document, task, submit } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'as submitted')), users.owner.id)
      assert.equal((await submit('')).status, 200)
      const before = (await db.pool.query('SELECT html, ydoc FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      // The collab server stores an edit it took just before the lock reached it.
      await write(document.id, doc(section(null, 'Findings', 'as submitted, then typed after')), users.owner.id)
      const after = (await db.pool.query('SELECT html, ydoc FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      assert.equal(after.html, before.html)
      assert.ok(after.ydoc.equals(before.ydoc))
      assert.doesNotMatch((await task()).blank_content, /typed after/)
    })

    await t.test('export: Word and PDF hold the sections and text as stored; readers may export, others may not', async () => {
      const { users, tokens, document } = await setup()
      await write(document.id, doc(section(null, 'Findings', 'Exported finding text'), section(null, 'Next actions', 'Exported next step')), users.owner.id)
      const download = async (format, token = tokens.owner) => {
        const response = await fetch(`${base}/api/documents/${document.id}/export?format=${format}`, { headers: { Authorization: `Bearer ${token}` } })
        return { status: response.status, type: response.headers.get('content-type'), bytes: Buffer.from(await response.arrayBuffer()) }
      }
      const word = await download('docx')
      assert.equal(word.status, 200, word.bytes.toString())
      assert.match(word.type, /wordprocessingml/)
      const { default: mammoth } = await import('mammoth')
      const text = (await mammoth.extractRawText({ buffer: word.bytes })).value.replace(/\s+/g, ' ')
      assert.match(text, /Findings Exported finding text Next actions Exported next step/)
      const pdf = await download('pdf', tokens.reviewer)
      assert.equal(pdf.status, 200, pdf.bytes.toString())
      assert.equal(pdf.type, 'application/pdf')
      assert.equal(pdf.bytes.subarray(0, 5).toString('latin1'), '%PDF-')
      assert.equal((await download('html')).status, 400)
      assert.equal((await download('pdf', await tokenFor(users.outsider))).status, 403)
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
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
