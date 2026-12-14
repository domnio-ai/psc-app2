import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

const BODY = 'The registry will open on Saturdays from January to clear the backlog.'

// One database per file: db.js creates its pool when first imported.
test('memos on live documents', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-memos-'))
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

    // owner: the author; manager: supervises the author; reviewer and member: approvers 1 and 2; outsider: none.
    const setup = async (overrides = {}) => {
      const users = await seedUsers(db.pool)
      const tokens = {}
      for (const role of Object.keys(users)) tokens[role] = await tokenFor(users[role])
      const created = await call('POST', '/api/memos', {
        token: tokens.owner,
        body: {
          subject: 'Saturday registry opening',
          to: 'The Secretary/CEO',
          classification: 'INTERNAL',
          approverIds: [users.reviewer.id, users.member.id],
          ...overrides,
        },
      })
      assert.equal(created.status, 201, JSON.stringify(created.data))
      return { users, tokens, memo: created.data }
    }
    const locked = async (documentId) => (await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])).rows[0].locked
    const write = async (documentId, userId, text) => {
      const sections = (await db.pool.query('SELECT id, title FROM document_sections WHERE document_id=$1 ORDER BY position', [documentId])).rows
      const json = doc(...sections.map((item, index) => section(item.id, item.title, index === 0 ? text : `${item.title} to follow.`)))
      await service.storeDocumentState(documentId, editedState(await storedState(db.pool, documentId), json), [userId])
    }

    await t.test('a new memo gets a reference, its chain and a live document with the four starting sections', async () => {
      const { memo, users, tokens } = await setup()
      assert.match(memo.reference, /^MEMO\/\d{4}\/\d{3}$/)
      assert.equal(memo.status, 'Draft')
      assert.deepEqual(memo.approvers.map((item) => item.id), [users.reviewer.id, users.member.id])
      assert.deepEqual(memo.permissions, { edit: true, submit: true, withdraw: false, decide: false })
      const opened = await call('POST', `/api/memos/${memo.id}/document`, { token: tokens.owner, body: {} })
      assert.equal(opened.status, 200, JSON.stringify(opened.data))
      assert.equal(opened.data.kind, 'memo')
      assert.equal(opened.data.access, 'edit')
      assert.deepEqual(opened.data.sections.map((item) => item.title), ['Purpose', 'Background', 'Details', 'Action required'])
      const templates = await call('POST', `/api/documents/${opened.data.id}/template-change`, {
        token: tokens.owner,
        body: { templateId: globalThis.crypto.randomUUID() },
      })
      assert.equal(templates.status, 422)
    })

    await t.test('the author and their manager edit, approvers read, others cannot open the memo', async () => {
      const { memo, users, tokens } = await setup()
      assert.equal(await service.documentAccess(users.owner, memo.documentId), 'edit')
      assert.equal(await service.documentAccess(users.manager, memo.documentId), 'edit')
      assert.equal(await service.documentAccess(users.reviewer, memo.documentId), 'read')
      assert.equal(await service.documentAccess(users.member, memo.documentId), 'read')
      assert.equal(await service.documentAccess(users.outsider, memo.documentId), 'none')
      assert.equal((await call('GET', `/api/memos/${memo.id}`, { token: tokens.outsider })).status, 403)
      assert.equal((await call('POST', `/api/memos/${memo.id}/document`, { token: tokens.outsider, body: {} })).status, 403)
      const changed = await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.reviewer, body: { subject: 'Changed by an approver' } })
      assert.equal(changed.status, 403)
    })

    await t.test('the memo downloads as a PSC internal-memo PDF for those who may open it', async () => {
      const { memo, users, tokens } = await setup()
      await write(memo.documentId, users.owner.id, 'The registry opens on Saturdays from January.')
      const pdf = await call('GET', `/api/memos/${memo.id}/pdf`, { token: tokens.reviewer })
      assert.equal(pdf.status, 200)
      assert.equal(Buffer.from(pdf.data).subarray(0, 5).toString(), '%PDF-')
      assert.equal((await call('GET', `/api/memos/${memo.id}/pdf`, { token: tokens.outsider })).status, 403)
    })

    await t.test('the chain refuses the author, repeats and more than five approvers', async () => {
      const { memo, users, tokens } = await setup()
      const own = await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { approverIds: [users.owner.id] } })
      assert.equal(own.status, 422)
      const twice = await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { approverIds: [users.member.id, users.member.id] } })
      assert.equal(twice.status, 422)
      const many = Array.from({ length: 6 }, () => globalThis.crypto.randomUUID())
      assert.equal((await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { approverIds: many } })).status, 400)
      const empty = await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { approverIds: [] } })
      assert.equal(empty.status, 200)
      const submitted = await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      assert.equal(submitted.status, 422)
    })

    await t.test('submit locks the memo; approvers act in order; a return goes back to the author and the chain restarts', async () => {
      const { memo, users, tokens } = await setup()
      await write(memo.documentId, users.owner.id, BODY)
      const submitted = await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      assert.equal(submitted.status, 200, JSON.stringify(submitted.data))
      assert.equal(submitted.data.status, 'In Review')
      assert.equal(submitted.data.currentStep, 1)
      assert.equal(await locked(memo.documentId), true)
      assert.equal(await service.documentAccess(users.owner, memo.documentId), 'read')
      assert.equal((await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { subject: 'Too late' } })).status, 409)

      // Only the approver whose turn it is decides.
      assert.equal((await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.member, body: {} })).status, 403)
      assert.equal((await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.owner, body: {} })).status, 403)
      const first = await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.reviewer, body: { note: 'Fine by me.' } })
      assert.equal(first.status, 200, JSON.stringify(first.data))
      assert.equal(first.data.currentStep, 2)
      assert.deepEqual(first.data.approvers.map((item) => item.state), ['approved', 'current'])

      // A return needs a note, unlocks the memo and tells the author.
      assert.equal((await call('POST', `/api/memos/${memo.id}/return`, { token: tokens.member, body: { note: '' } })).status, 400)
      const returned = await call('POST', `/api/memos/${memo.id}/return`, { token: tokens.member, body: { note: 'Add the staffing cost.' } })
      assert.equal(returned.status, 200, JSON.stringify(returned.data))
      assert.equal(returned.data.status, 'Returned')
      assert.equal(await locked(memo.documentId), false)
      assert.equal(await service.documentAccess(users.owner, memo.documentId), 'edit')
      const notice = await db.pool.query("SELECT body FROM notifications WHERE user_id=$1 AND entity_type='memo' AND entity_id=$2 AND title LIKE 'Memo returned%'", [users.owner.id, memo.id])
      assert.equal(notice.rows[0]?.body, 'Add the staffing cost.')

      // Resubmitting starts again at the first approver.
      const again = await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      assert.equal(again.data.currentStep, 1)
      assert.deepEqual(again.data.approvers.map((item) => item.state), ['current', 'waiting'])
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1 ORDER BY number', [memo.documentId])).rows.map((row) => row.reason)
      assert.deepEqual(reasons, ['submit', 'approve', 'submit'])

      // The author can withdraw a memo under review.
      const withdrawn = await call('POST', `/api/memos/${memo.id}/withdraw`, { token: tokens.owner })
      assert.equal(withdrawn.data.status, 'Draft')
      assert.equal(await locked(memo.documentId), false)
    })

    await t.test('the last approval publishes the memo to the Repository as a PDF record', async () => {
      const { memo, users, tokens } = await setup()
      await write(memo.documentId, users.owner.id, BODY)
      await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.reviewer, body: {} })
      const final = await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.member, body: { note: 'Approved.' } })
      assert.equal(final.status, 200, JSON.stringify(final.data))
      assert.equal(final.data.status, 'Approved')
      assert.ok(final.data.repositoryDocumentId)
      assert.equal(await locked(memo.documentId), true)
      assert.deepEqual(final.data.history.map((item) => item.action), ['created', 'submitted', 'approved', 'approved', 'published'])

      const record = (await db.pool.query('SELECT * FROM knowledge_items WHERE id=$1', [final.data.repositoryDocumentId])).rows[0]
      assert.equal(record.status, 'Published')
      assert.equal(record.document_type, 'Memo')
      assert.equal(record.category, 'Memos')
      assert.equal(record.classification, 'INTERNAL')
      assert.equal(record.felix_enabled, false)
      assert.equal(record.created_by, users.owner.id)
      assert.match(record.record_number, /^PSC\/[A-Z0-9]+\/MEM\/\d{4}\/\d{4}$/)
      const version = (await db.pool.query('SELECT * FROM knowledge_versions WHERE knowledge_id=$1', [record.id])).rows[0]
      assert.equal(version.mime_type, 'application/pdf')
      const pdf = await fs.readFile(path.join(uploadDir, version.storage_path))
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
      // An internal memo is readable by staff through the Repository.
      assert.equal((await db.pool.query('SELECT 1 FROM document_access_policies WHERE knowledge_id=$1', [record.id])).rowCount, 0)
      const export_ = await call('GET', `/api/documents/${memo.documentId}/export?format=pdf`, { token: tokens.reviewer })
      assert.equal(export_.status, 200)
      // Approved memos cannot be submitted again.
      assert.equal((await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })).status, 409)
    })

    await t.test('a confidential memo is published readable only by its author and approvers', async () => {
      const { memo, users, tokens } = await setup({ classification: 'CONFIDENTIAL', approverIds: [] })
      await call('PATCH', `/api/memos/${memo.id}`, { token: tokens.owner, body: { approverIds: [users.manager.id] } })
      await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      const final = await call('POST', `/api/memos/${memo.id}/approve`, { token: tokens.manager, body: {} })
      assert.equal(final.status, 200, JSON.stringify(final.data))
      const policy = (await db.pool.query('SELECT reader_scope FROM document_access_policies WHERE knowledge_id=$1', [final.data.repositoryDocumentId])).rows[0]
      assert.equal(policy.reader_scope, 'NAMED_USERS')
      const grants = (await db.pool.query('SELECT user_id FROM document_access_grants WHERE knowledge_id=$1', [final.data.repositoryDocumentId])).rows.map((row) => row.user_id).sort()
      assert.deepEqual(grants, [users.owner.id, users.manager.id].sort())
    })

    await t.test('the memo list shows my memos and those awaiting my approval', async () => {
      const { memo, tokens } = await setup()
      await call('POST', `/api/memos/${memo.id}/submit`, { token: tokens.owner })
      const mine = (await call('GET', '/api/memos', { token: tokens.owner })).data.find((item) => item.id === memo.id)
      assert.equal(mine.mine, true)
      assert.equal(mine.awaitingMe, false)
      const waiting = (await call('GET', '/api/memos', { token: tokens.reviewer })).data.find((item) => item.id === memo.id)
      assert.equal(waiting.awaitingMe, true)
      const later = (await call('GET', '/api/memos', { token: tokens.member })).data.find((item) => item.id === memo.id)
      assert.equal(later.awaitingMe, false)
      assert.equal((await call('GET', '/api/memos', { token: tokens.outsider })).data.some((item) => item.id === memo.id), false)
    })
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await appPool?.end?.().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
