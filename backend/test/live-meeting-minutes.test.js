import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

const DISCUSSION = 'The committee agreed the registry queue system cut waiting times by a third. '

// One database per file: db.js creates its pool when first imported.
test('meeting minutes on live documents', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-minutes-'))
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  process.env.UPLOAD_DIR = uploadDir
  let appPool
  let server
  try {
    const { default: app } = await import('../src/app.js')
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    const service = await import('../src/live-documents/document-service.js')
    const { minutesSections, runMeetingMinutesMigration } = await import('../src/live-documents/minutes-migration.js')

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
      const init = { method, headers: {} }
      if (token) init.headers.Authorization = `Bearer ${token}`
      if (body !== undefined) {
        init.body = JSON.stringify(body)
        init.headers['Content-Type'] = 'application/json'
      }
      const response = await fetch(`${base}${url}`, init)
      const type = response.headers.get('content-type') ?? ''
      return { status: response.status, data: type.includes('application/json') ? await response.json() : await response.arrayBuffer() }
    }

    // owner: organiser and chair; manager: supervises the owner; member: secretary;
    // helper: a participant; reviewer: the minutes reviewer; outsider: none.
    const setup = async () => {
      const users = await seedUsers(db.pool)
      const helper = (
        await db.pool.query(
          `INSERT INTO users(name, email, password_hash, role, division, must_change_password)
           VALUES ('Test helper', $1, 'x', 'Researcher', 'Test Division', FALSE) RETURNING id, role`,
          [`helper.${globalThis.crypto.randomUUID().slice(0, 6)}@example.test`],
        )
      ).rows[0]
      users.helper = { ...helper, name: 'Test helper' }
      const meeting = (
        await db.pool.query(
          `INSERT INTO meetings(title, start_at, created_by, chair_id, secretary_id, reviewer_id)
           VALUES ($1, NOW(), $2, $2, $3, $4) RETURNING *`,
          [`Registry committee ${globalThis.crypto.randomUUID().slice(0, 6)}`, users.owner.id, users.member.id, users.reviewer.id],
        )
      ).rows[0]
      await db.pool.query("INSERT INTO meeting_participants(meeting_id, user_id, attendance_status) VALUES ($1, $2, 'Present')", [meeting.id, helper.id])
      const tokens = {}
      for (const role of Object.keys(users)) tokens[role] = await tokenFor(users[role])
      const generated = await call('POST', `/api/meetings/${meeting.id}/minutes/generate`, { token: tokens.owner })
      assert.equal(generated.status, 200, JSON.stringify(generated.data))
      return { users, tokens, meeting }
    }
    const open = (meetingId, token) => call('POST', `/api/meetings/${meetingId}/minutes-document`, { token, body: {} })
    const minutesRow = async (meetingId) =>
      (await db.pool.query('SELECT * FROM meeting_minutes WHERE meeting_id=$1 ORDER BY version_no DESC LIMIT 1', [meetingId])).rows[0]
    const locked = async (documentId) => (await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])).rows[0].locked

    await t.test('the stored minutes split into sections at their level-2 headings', () => {
      const sections = minutesSections('# Committee\n\nDate: today\n\n## Attendance\n- A — Present\n\n## Decisions\n1. Adopt the plan')
      assert.deepEqual(sections.map((item) => [item.section_key, item.title]), [
        ['meeting-details', 'Meeting details'],
        ['attendance', 'Attendance'],
        ['decisions', 'Decisions'],
      ])
      assert.match(sections[0].content, /<h1>Committee<\/h1>/)
      assert.match(sections[2].content, /<ol><li>Adopt the plan<\/li><\/ol>/)
      assert.deepEqual(minutesSections('<h2>Notes &amp; actions</h2><p>x</p>').map((item) => item.title), ['Notes & actions'])
    })

    await t.test('opening creates the document from the generated minutes, once; none before minutes exist', async () => {
      const { tokens, meeting, users } = await setup()
      const first = await open(meeting.id, tokens.owner)
      assert.equal(first.status, 201, JSON.stringify(first.data))
      assert.equal(first.data.kind, 'meeting_minutes')
      assert.deepEqual(
        first.data.sections.map((item) => item.title),
        ['Meeting details', 'Attendance', 'Agenda', 'Discussion record', 'Decisions', 'Actions'],
      )
      const again = await open(meeting.id, tokens.helper)
      assert.equal(again.status, 200)
      assert.equal(again.data.id, first.data.id)
      const row = (await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [first.data.id])).rows[0]
      assert.equal(row.owner_id, users.owner.id)
      const state = (await db.pool.query('SELECT content_text FROM document_state WHERE document_id=$1', [first.data.id])).rows[0]
      assert.match(state.content_text, /Test helper — Present/)
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1', [first.data.id])).rows.map((item) => item.reason)
      assert.deepEqual(reasons, ['migration'])

      const empty = (
        await db.pool.query('INSERT INTO meetings(title, start_at, created_by) VALUES ($1, NOW(), $2) RETURNING id', ['No minutes yet', users.owner.id])
      ).rows[0]
      const refused = await open(empty.id, tokens.owner)
      assert.equal(refused.status, 409)
    })

    await t.test('who may edit, read or not open them; the old save, generate and template change refuse', async () => {
      const { tokens, meeting, users } = await setup()
      const { data } = await open(meeting.id, tokens.owner)
      const access = {}
      for (const role of ['owner', 'manager', 'member', 'helper', 'reviewer', 'outsider']) access[role] = await service.documentAccess(users[role], data.id)
      assert.deepEqual(access, { owner: 'edit', manager: 'edit', member: 'edit', helper: 'read', reviewer: 'read', outsider: 'none' })
      const row = (await db.pool.query('SELECT * FROM documents WHERE id=$1', [data.id])).rows[0]
      assert.equal(await service.isReportOwnerOrManager(users.member, row), true)
      assert.equal(await service.isReportOwnerOrManager(users.helper, row), false)
      assert.equal((await open(meeting.id, tokens.outsider)).status, 403)

      const oldSave = await call('PATCH', `/api/meetings/${meeting.id}/minutes`, { token: tokens.owner, body: { content: '<p>Old path</p>' } })
      assert.equal(oldSave.status, 409)
      assert.equal(oldSave.data.code, 'LIVE_DOCUMENT')
      const regenerate = await call('POST', `/api/meetings/${meeting.id}/minutes/generate`, { token: tokens.owner })
      assert.equal(regenerate.status, 409)
      const template = (
        await db.pool.query(
          `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
           VALUES ($1, $1, 'Research', '[{"key":"overview","title":"Overview"}]', 'Approved') RETURNING id`,
          [`research-${globalThis.crypto.randomUUID().slice(0, 8)}`],
        )
      ).rows[0]
      const changed = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.owner, body: { templateId: template.id } })
      assert.equal(changed.status, 422)

      const assign = (token, ownerId) => call('PATCH', `/api/documents/${data.id}/sections/${data.sections[3].id}`, { token, body: { ownerId } })
      assert.equal((await assign(tokens.owner, users.outsider.id)).status, 422)
      assert.equal((await assign(tokens.owner, users.helper.id)).status, 200)
    })

    await t.test('submit writes the live minutes back and locks them; returning unlocks; a new version starts from the live text', async () => {
      const { tokens, meeting, users } = await setup()
      const { data } = await open(meeting.id, tokens.owner)
      const details = data.sections[0]
      const discussion = data.sections.find((item) => item.title === 'Discussion record')
      const edited = editedState(
        await storedState(db.pool, data.id),
        doc(
          { ...section(details.id, 'Meeting details', 'Registry committee, held in the board room.'), attrs: { sectionId: details.id, templateKey: 'meeting-details' } },
          section(discussion.id, 'Discussion record', `${DISCUSSION}Written in the live editor.`),
          section(null, 'Next meeting', 'The first Monday of next month.'),
        ),
      )
      await service.storeDocumentState(data.id, edited, [users.member.id])

      const submitted = await call('POST', `/api/meetings/${meeting.id}/minutes/submit`, { token: tokens.member, body: { reviewerId: users.reviewer.id } })
      assert.equal(submitted.status, 200, JSON.stringify(submitted.data))
      const stored = await minutesRow(meeting.id)
      assert.equal(stored.status, 'Submitted')
      assert.match(stored.content, /^<p>Registry committee, held in the board room\.<\/p><h2>Discussion record<\/h2>/)
      assert.match(stored.content, /Written in the live editor\./)
      assert.match(stored.content, /<h2>Next meeting<\/h2>/)
      assert.equal(await locked(data.id), true)
      assert.equal(await service.documentAccess(users.owner, data.id), 'read')
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1 ORDER BY number', [data.id])).rows.map((item) => item.reason)
      assert.deepEqual(reasons, ['migration', 'submit'])

      const returned = await call('POST', `/api/meetings/${meeting.id}/minutes/review`, { token: tokens.reviewer, body: { decision: 'Returned', comments: 'Add the venue.' } })
      assert.equal(returned.status, 200, JSON.stringify(returned.data))
      assert.equal(await locked(data.id), false)
      assert.equal(await service.documentAccess(users.owner, data.id), 'edit')

      // Approved minutes stay as approved; a new version is a new draft copied from the live text.
      const resubmitted = await call('POST', `/api/meetings/${meeting.id}/minutes/submit`, { token: tokens.owner, body: { reviewerId: users.reviewer.id } })
      assert.equal(resubmitted.status, 200, JSON.stringify(resubmitted.data))
      const approved = await call('POST', `/api/meetings/${meeting.id}/minutes/review`, { token: tokens.reviewer, body: { decision: 'Approved' } })
      assert.equal(approved.status, 200, JSON.stringify(approved.data))
      assert.ok(approved.data.repository_document_id, 'the approved minutes are published to the Repository')
      assert.equal(await locked(data.id), true)
      Object.assign(stored, await minutesRow(meeting.id))
      const next = await call('POST', `/api/meetings/${meeting.id}/minutes/generate`, { token: tokens.owner })
      assert.equal(next.status, 200, JSON.stringify(next.data))
      const draft = await minutesRow(meeting.id)
      assert.equal(draft.version_no, stored.version_no + 1)
      assert.equal(draft.status, 'Draft')
      assert.match(draft.content, /Written in the live editor\./)
      assert.equal((await db.pool.query('SELECT content FROM meeting_minutes WHERE id=$1', [stored.id])).rows[0].content, stored.content)
      assert.equal(await locked(data.id), false)
    })

    await t.test('the minutes owner follows the meeting organiser', async () => {
      const { tokens, meeting, users } = await setup()
      const { data } = await open(meeting.id, tokens.owner)
      await db.pool.query('UPDATE meetings SET created_by=$2 WHERE id=$1', [meeting.id, users.member.id])
      assert.equal((await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [data.id])).rows[0].owner_id, users.member.id)
    })

    await t.test('the migration dry-run converts without writing', async () => {
      const { meeting } = await setup()
      const dryRun = await runMeetingMinutesMigration()
      assert.equal(dryRun.mode, 'dry-run')
      assert.ok(dryRun.candidates >= 1)
      assert.equal(dryRun.created, 0)
      assert.equal(dryRun.failed.length, 0)
      assert.equal((await db.pool.query('SELECT 1 FROM documents WHERE entity_id=$1', [meeting.id])).rowCount, 0)
    })
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await appPool?.end?.().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
