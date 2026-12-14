import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import jwt from 'jsonwebtoken'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

// Smallest valid headers for each allowed image type (the routes only sniff the leading bytes).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body')])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg body')])
const GIF = Buffer.from('GIF89a gif body')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 webp body')])
const ROLES = ['owner', 'manager', 'reviewer', 'member', 'outsider']
const EDITORS = new Set(['owner', 'manager'])

// One database per file: db.js creates its pool when first imported.
test('live document REST routes', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-routes-'))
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
    const { jsonToHtml } = await import('../src/live-documents/render.js')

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
    const setup = async ({ create = true } = {}) => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      const tokens = {}
      for (const role of ROLES) tokens[role] = await tokenFor(users[role])
      const document = create ? await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId) : null
      return { users, tokens, assignmentId, taskId, document }
    }
    const call = async (method, url, { token, body, raw, type, headers = {} } = {}) => {
      const init = { method, headers: { ...headers } }
      if (token) init.headers.Authorization = `Bearer ${token}`
      if (raw !== undefined) {
        init.body = raw
        init.headers['Content-Type'] = type
      } else if (body !== undefined) {
        init.body = JSON.stringify(body)
        init.headers['Content-Type'] = 'application/json'
      }
      const response = await fetch(`${base}${url}`, init)
      const contentType = response.headers.get('content-type') ?? ''
      const data = contentType.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer())
      return { status: response.status, data, headers: response.headers }
    }
    const lock = (taskId) =>
      db.pool.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId])
    const template = async (key) =>
      (await db.pool.query('SELECT id, sections FROM document_templates WHERE template_key=$1', [key])).rows[0]
    const researchTemplate = async () =>
      (
        await db.pool.query(
          `INSERT INTO document_templates(template_key, name, context, sections)
           VALUES ($1, 'Research template', 'Research', '[{"key":"method","title":"Method"}]') RETURNING id`,
          [`research-${globalThis.crypto.randomUUID()}`],
        )
      ).rows[0].id
    const snapshotReasons = async (documentId) =>
      (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1 ORDER BY number', [documentId])).rows.map(
        (row) => row.reason,
      )
    const writeContent = async (documentId, json, userId) => {
      const next = editedState(await storedState(db.pool, documentId), json)
      await service.storeDocumentState(documentId, next, [userId])
    }
    const firstSection = async (documentId) =>
      (await db.pool.query('SELECT id FROM document_sections WHERE document_id=$1 ORDER BY position LIMIT 1', [documentId])).rows[0].id

    await t.test('create is idempotent and only an editor can start the report', async () => {
      const { users, tokens, assignmentId, taskId } = await setup({ create: false })
      const tasksUrl = `/api/assignments/${assignmentId}/tasks/${taskId}/report-document`
      for (const role of ['reviewer', 'member', 'outsider']) {
        assert.equal((await call('POST', tasksUrl, { token: tokens[role], body: {} })).status, 403, role)
      }
      const standard = await template('task-standard-report')
      const created = await call('POST', tasksUrl, { token: tokens.owner, body: { templateId: standard.id } })
      assert.equal(created.status, 201)
      const again = await call('POST', tasksUrl, { token: tokens.manager, body: {} })
      assert.equal(again.status, 200)
      assert.equal(again.data.id, created.data.id)
      const view = created.data
      assert.equal(view.kind, 'task_report')
      assert.equal(view.ownerId, users.owner.id)
      assert.equal(view.templateId, standard.id)
      assert.equal(view.locked, false)
      assert.equal(view.access, 'edit')
      assert.equal(view.collabUrl, '/collab')
      assert.equal(view.documentName, `document:${view.id}`)
      assert.deepEqual(
        view.sections.map((s) => s.title),
        standard.sections.map((s) => s.title),
      )
      for (const s of view.sections) assert.deepEqual(Object.keys(s).sort(), ['id', 'ownerId', 'position', 'status', 'title'])
      // An existing document opens for readers too.
      assert.equal((await call('POST', tasksUrl, { token: tokens.reviewer, body: {} })).status, 200)
      assert.equal((await call('POST', tasksUrl, { token: tokens.outsider, body: {} })).status, 403)
      assert.equal((await call('POST', tasksUrl, { body: {} })).status, 401)
      // Bad ids are 404, a bad body 400.
      assert.equal((await call('POST', `/api/assignments/nope/tasks/${taskId}/report-document`, { token: tokens.owner, body: {} })).status, 404)
      assert.equal((await call('POST', `/api/assignments/${assignmentId}/tasks/nope/report-document`, { token: tokens.owner, body: {} })).status, 404)
      assert.equal((await call('POST', tasksUrl, { token: tokens.owner, body: { templateId: 'x' } })).status, 400)
    })

    await t.test('a task report cannot be created from a research template', async () => {
      const { tokens, assignmentId, taskId } = await setup({ create: false })
      const tasksUrl = `/api/assignments/${assignmentId}/tasks/${taskId}/report-document`
      const refused = await call('POST', tasksUrl, { token: tokens.owner, body: { templateId: await researchTemplate() } })
      assert.equal(refused.status, 422)
      const count = await db.pool.query('SELECT count(*)::int n FROM documents WHERE entity_id=$1', [taskId])
      assert.equal(count.rows[0].n, 0)
    })

    await t.test('GET a document: access per role, assetToken, and knowledge ids fall through', async () => {
      const { users, tokens, document } = await setup()
      const expected = { owner: 'edit', manager: 'edit', reviewer: 'read', member: 'read' }
      for (const role of ROLES) {
        const result = await call('GET', `/api/documents/${document.id}`, { token: tokens[role] })
        if (role === 'outsider') {
          assert.equal(result.status, 403)
          continue
        }
        assert.equal(result.status, 200, role)
        assert.equal(result.data.access, expected[role], role)
        const claims = jwt.verify(result.data.assetToken, process.env.JWT_SECRET, { issuer: 'psc-app2', audience: 'psc-app2-asset' })
        assert.equal(claims.sub, users[role].id)
        assert.equal(claims.doc, document.id)
        assert.ok(claims.exp - claims.iat <= 3600)
      }
      await lock(document.entity_id)
      const locked = await call('GET', `/api/documents/${document.id}`, { token: tokens.owner })
      assert.equal(locked.data.locked, true)
      assert.equal(locked.data.access, 'read')
      // An id that is not a live document is left to the knowledge-document route behind it.
      const other = await call('GET', `/api/documents/${globalThis.crypto.randomUUID()}`, { token: tokens.owner })
      assert.notEqual(other.status, 500)
      assert.equal(other.data.access, undefined)
    })

    await t.test('PATCH a section: owner changes for owner/manager, status for editors', async () => {
      const { users, tokens, document } = await setup()
      const sectionId = await firstSection(document.id)
      const url = `/api/documents/${document.id}/sections/${sectionId}`
      for (const role of ROLES) {
        const status = await call('PATCH', url, { token: tokens[role], body: { status: 'In Progress' } })
        assert.equal(status.status, EDITORS.has(role) ? 200 : 403, `${role} status`)
        const owner = await call('PATCH', url, { token: tokens[role], body: { ownerId: users.member.id } })
        assert.equal(owner.status, EDITORS.has(role) ? 200 : 403, `${role} owner`)
      }
      const updated = await call('PATCH', url, { token: tokens.owner, body: { status: 'Ready', ownerId: null } })
      assert.deepEqual({ status: updated.data.status, ownerId: updated.data.ownerId }, { status: 'Ready', ownerId: null })
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: { status: 'Done' } })).status, 400)
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: {} })).status, 400)
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: { ownerId: globalThis.crypto.randomUUID() } })).status, 400)
      // The section owner must be able to open the assignment.
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: { ownerId: users.outsider.id } })).status, 422)
      const kept = (await db.pool.query('SELECT owner_id FROM document_sections WHERE id=$1', [sectionId])).rows[0]
      assert.equal(kept.owner_id, null)
      const assigned = await call('PATCH', url, { token: tokens.manager, body: { ownerId: users.reviewer.id } })
      assert.equal(assigned.data.ownerId, users.reviewer.id)
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: { ownerId: null } })).data.ownerId, null)
      assert.equal((await call('PATCH', `/api/documents/${document.id}/sections/not-a-uuid`, { token: tokens.owner, body: { status: 'Ready' } })).status, 404)
      assert.equal((await call('PATCH', `/api/documents/${document.id}/sections/${globalThis.crypto.randomUUID()}`, { token: tokens.owner, body: { status: 'Ready' } })).status, 404)
      await lock(document.entity_id)
      assert.equal((await call('PATCH', url, { token: tokens.owner, body: { status: 'Complete' } })).status, 409)
      assert.equal((await call('PATCH', url, { token: tokens.manager, body: { ownerId: users.owner.id } })).status, 409)
      assert.equal((await call('PATCH', url, { token: tokens.reviewer, body: { status: 'Complete' } })).status, 403)
    })

    await t.test('template change: owner/manager only, snapshot first, 409 when locked', async () => {
      const { tokens, document } = await setup()
      const note = await template('task-technical-note')
      const url = `/api/documents/${document.id}/template-change`
      for (const role of ['reviewer', 'member', 'outsider']) {
        assert.equal((await call('POST', url, { token: tokens[role], body: { templateId: note.id } })).status, 403, role)
      }
      const changed = await call('POST', url, { token: tokens.manager, body: { templateId: note.id } })
      assert.equal(changed.status, 200)
      assert.deepEqual(changed.data.templateSections, note.sections.map(({ key, title }) => ({ key, title })))
      const snapshot = (await db.pool.query('SELECT reason FROM document_snapshots WHERE id=$1', [changed.data.snapshotId])).rows[0]
      assert.equal(snapshot.reason, 'template_change')
      const row = (await db.pool.query('SELECT template_id FROM documents WHERE id=$1', [document.id])).rows[0]
      assert.equal(row.template_id, note.id)
      assert.equal((await call('POST', url, { token: tokens.owner, body: { templateId: globalThis.crypto.randomUUID() } })).status, 400)
      assert.equal((await call('POST', url, { token: tokens.owner, body: {} })).status, 400)
      const before = await snapshotReasons(document.id)
      assert.equal((await call('POST', url, { token: tokens.owner, body: { templateId: await researchTemplate() } })).status, 422)
      assert.deepEqual(await snapshotReasons(document.id), before, 'a refused change takes no snapshot')
      assert.equal((await db.pool.query('SELECT template_id FROM documents WHERE id=$1', [document.id])).rows[0].template_id, note.id)
      await lock(document.entity_id)
      assert.equal((await call('POST', url, { token: tokens.owner, body: { templateId: note.id } })).status, 409)
      assert.deepEqual(await snapshotReasons(document.id), before, 'a locked document gets no template_change snapshot')
      assert.equal((await call('POST', url, { token: tokens.reviewer, body: { templateId: note.id } })).status, 403)
    })

    await t.test('a submit that locks the document mid-change refuses the template change', async () => {
      const { tokens, document } = await setup()
      const note = await template('task-technical-note')
      const submit = await db.pool.connect()
      try {
        await submit.query('BEGIN')
        // The task trigger locks the documents row until this transaction ends.
        await submit.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [document.entity_id])
        const change = call('POST', `/api/documents/${document.id}/template-change`, { token: tokens.owner, body: { templateId: note.id } })
        const waiting = async () =>
          (await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rowCount
        for (let tries = 0; !(await waiting()) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20))
        await submit.query('COMMIT')
        assert.equal((await change).status, 409)
      } finally {
        submit.release()
      }
      assert.deepEqual(await snapshotReasons(document.id), [])
      assert.equal((await db.pool.query('SELECT template_id FROM documents WHERE id=$1', [document.id])).rows[0].template_id, null)
    })

    await t.test('a submit that locks the document mid-restore refuses the restore', async () => {
      const { users, tokens, document } = await setup()
      await writeContent(document.id, doc(section(null, 'Findings', 'version one')), users.owner.id)
      const first = await call('POST', `/api/documents/${document.id}/snapshots`, { token: tokens.owner, body: { reason: 'manual' } })
      const submit = await db.pool.connect()
      try {
        await submit.query('BEGIN')
        await submit.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [document.entity_id])
        const restore = call('POST', `/api/documents/${document.id}/snapshots/${first.data.id}/restore`, { token: tokens.owner })
        const waiting = async () =>
          (await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rowCount
        for (let tries = 0; !(await waiting()) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20))
        await submit.query('COMMIT')
        assert.equal((await restore).status, 409)
      } finally {
        submit.release()
      }
      assert.deepEqual(await snapshotReasons(document.id), ['manual'])
    })

    await t.test('snapshots: list, read, manual and restore', async () => {
      const { users, tokens, document } = await setup()
      await writeContent(document.id, doc(section(null, 'Findings', 'version one')), users.owner.id)
      const url = `/api/documents/${document.id}/snapshots`
      for (const role of ROLES) {
        const manual = await call('POST', url, { token: tokens[role], body: { reason: 'manual' } })
        assert.equal(manual.status, EDITORS.has(role) ? 201 : 403, role)
      }
      assert.equal((await call('POST', url, { token: tokens.owner, body: { reason: 'submit' } })).status, 400)
      for (const role of ROLES) {
        assert.equal((await call('GET', url, { token: tokens[role] })).status, role === 'outsider' ? 403 : 200, role)
      }
      const list = (await call('GET', url, { token: tokens.reviewer })).data
      assert.equal(list.length, 2)
      assert.deepEqual(Object.keys(list[0]).sort(), ['createdAt', 'createdBy', 'createdByName', 'id', 'number', 'reason'])
      const first = list.find((s) => s.number === 1)
      assert.equal(first.reason, 'manual')
      assert.equal(first.createdBy, users.owner.id)

      const read = await call('GET', `${url}/${first.id}`, { token: tokens.member })
      assert.equal(read.status, 200)
      assert.match(read.data.html, /version one/)
      assert.equal(read.data.html, jsonToHtml(read.data.contentJson))
      assert.equal((await call('GET', `${url}/${first.id}`, { token: tokens.outsider })).status, 403)
      assert.equal((await call('GET', `${url}/${globalThis.crypto.randomUUID()}`, { token: tokens.owner })).status, 404)
      assert.equal((await call('GET', `${url}/bad`, { token: tokens.owner })).status, 404)

      await writeContent(document.id, doc(section(null, 'Findings', 'version two')), users.owner.id)
      const restoreUrl = `${url}/${first.id}/restore`
      for (const role of ['reviewer', 'member', 'outsider']) {
        assert.equal((await call('POST', restoreUrl, { token: tokens[role] })).status, 403, role)
      }
      const restored = await call('POST', restoreUrl, { token: tokens.owner })
      assert.equal(restored.status, 200)
      assert.deepEqual(restored.data.contentJson, read.data.contentJson)
      const reasons = await snapshotReasons(document.id)
      assert.equal(reasons.at(-1), 'restore')
      const restoreSnapshot = (
        await db.pool.query("SELECT html FROM document_snapshots WHERE document_id=$1 AND reason='restore'", [document.id])
      ).rows[0]
      assert.match(restoreSnapshot.html, /version two/, 'the restore snapshot keeps the state it replaces')
      // The route does not change the stored state: the client applies the restore.
      const state = (await db.pool.query('SELECT html FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      assert.match(state.html, /version two/)
      const ownerName = (await db.pool.query('SELECT name FROM users WHERE id=$1', [users.owner.id])).rows[0].name
      assert.equal(first.createdByName, ownerName)

      // A version remembers its template, and restoring it puts that template back.
      const templateOf = async () => (await db.pool.query('SELECT template_id FROM documents WHERE id=$1', [document.id])).rows[0].template_id
      const standard = await template('task-standard-report')
      const note = await template('task-technical-note')
      await db.pool.query('UPDATE documents SET template_id=$2 WHERE id=$1', [document.id, standard.id])
      const changed = await call('POST', `/api/documents/${document.id}/template-change`, { token: tokens.owner, body: { templateId: note.id } })
      assert.equal(await templateOf(), note.id)
      const undone = await call('POST', `${url}/${changed.data.snapshotId}/restore`, { token: tokens.owner })
      assert.equal(undone.status, 200)
      assert.equal(undone.data.templateId, standard.id)
      assert.equal(await templateOf(), standard.id, 'undoing a template change puts the previous template back')
      const latest = (await db.pool.query('SELECT reason, template_id FROM document_snapshots WHERE document_id=$1 ORDER BY number DESC LIMIT 1', [document.id])).rows[0]
      assert.deepEqual(latest, { reason: 'restore', template_id: note.id }, 'the restore copy keeps the template it replaces')
      assert.equal((await call('POST', restoreUrl, { token: tokens.owner })).status, 200)
      assert.equal(await templateOf(), null, 'version 1 was taken without a template')

      await lock(document.entity_id)
      assert.equal((await call('POST', restoreUrl, { token: tokens.owner })).status, 409)
      assert.equal((await call('POST', restoreUrl, { token: tokens.reviewer })).status, 403)
      assert.equal((await call('POST', url, { token: tokens.owner, body: { reason: 'manual' } })).status, 409)
      assert.equal((await call('POST', url, { token: tokens.member, body: { reason: 'manual' } })).status, 403)
    })

    await t.test('submit-snapshot: owner/manager only; html is jsonToHtml of the stored state', async () => {
      const { users, tokens, document } = await setup()
      await writeContent(document.id, doc(section(null, 'Summary', 'submitted words')), users.manager.id)
      const url = `/api/documents/${document.id}/submit-snapshot`
      for (const role of ['reviewer', 'member', 'outsider']) {
        assert.equal((await call('POST', url, { token: tokens[role] })).status, 403, role)
      }
      const submitted = await call('POST', url, { token: tokens.owner })
      assert.equal(submitted.status, 201)
      const state = (await db.pool.query('SELECT content_json FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      assert.equal(submitted.data.html, jsonToHtml(state.content_json))
      assert.match(submitted.data.html, /submitted words/)
      const snapshot = (await db.pool.query('SELECT reason, html FROM document_snapshots WHERE id=$1', [submitted.data.snapshotId])).rows[0]
      assert.deepEqual(snapshot, { reason: 'submit', html: submitted.data.html })
      assert.equal((await call('POST', url, { token: tokens.manager })).status, 201)
      await lock(document.entity_id)
      assert.equal((await call('POST', url, { token: tokens.owner })).status, 409)
      assert.equal((await call('POST', url, { token: tokens.manager })).status, 409)
      assert.equal((await call('POST', url, { token: tokens.reviewer })).status, 403)
      assert.deepEqual(await snapshotReasons(document.id), ['submit', 'submit'])
    })

    await t.test('assets: upload rules, dedupe, and reading by bearer or asset token', async () => {
      const { tokens, document } = await setup()
      const url = `/api/documents/${document.id}/assets`
      for (const role of ['reviewer', 'member', 'outsider']) {
        assert.equal((await call('POST', url, { token: tokens[role], raw: PNG, type: 'image/png' })).status, 403, role)
      }
      assert.equal((await call('POST', url, { raw: PNG, type: 'image/png' })).status, 401)
      const uploads = {}
      for (const [type, bytes] of [['image/png', PNG], ['image/jpeg', JPEG], ['image/gif', GIF], ['image/webp', WEBP]]) {
        const uploaded = await call('POST', url, { token: tokens.owner, raw: bytes, type })
        assert.equal(uploaded.status, 201, type)
        assert.equal(uploaded.data.url, `/api/documents/${document.id}/assets/${uploaded.data.id}`)
        uploads[type] = uploaded.data
      }
      // Same bytes, same asset.
      const again = await call('POST', url, { token: tokens.manager, raw: PNG, type: 'image/png' })
      assert.equal(again.data.id, uploads['image/png'].id)
      const rows = (await db.pool.query('SELECT storage_key, sha256, bytes FROM document_assets WHERE document_id=$1', [document.id])).rows
      assert.equal(rows.length, 4)
      for (const row of rows) {
        assert.equal(row.storage_key, `documents/${document.id}/${row.sha256}`)
        const stored = await fs.readFile(path.join(uploadDir, 'documents', document.id, row.sha256))
        assert.equal(stored.length, Number(row.bytes))
      }

      // Type rules: a declared type the bytes do not match, other types, too large.
      assert.equal((await call('POST', url, { token: tokens.owner, raw: GIF, type: 'image/png' })).status, 415)
      assert.equal((await call('POST', url, { token: tokens.owner, raw: Buffer.from('<svg/>'), type: 'image/svg+xml' })).status, 415)
      assert.equal((await call('POST', url, { token: tokens.owner, raw: PNG, type: 'application/octet-stream' })).status, 415)
      assert.equal((await call('POST', url, { token: tokens.owner, body: { image: 'x' } })).status, 415)
      const tooLarge = Buffer.alloc(25 * 1024 * 1024 + 1)
      PNG.copy(tooLarge)
      assert.equal((await call('POST', url, { token: tokens.owner, raw: tooLarge, type: 'image/png' })).status, 413)

      // Reading with the bearer token.
      const assetUrl = uploads['image/png'].url
      for (const role of ROLES) {
        const read = await call('GET', assetUrl, { token: tokens[role] })
        assert.equal(read.status, role === 'outsider' ? 403 : 200, role)
        if (role === 'outsider') continue
        assert.ok(read.data.equals(PNG))
        assert.equal(read.headers.get('content-type'), 'image/png')
        assert.equal(read.headers.get('cache-control'), 'private, max-age=3600')
        assert.equal(read.headers.get('x-content-type-options'), 'nosniff')
      }
      assert.equal((await call('GET', assetUrl)).status, 401)
      assert.equal((await call('GET', `${url}/${globalThis.crypto.randomUUID()}`, { token: tokens.owner })).status, 404)
      assert.equal((await call('GET', `${url}/bad`, { token: tokens.owner })).status, 404)

      // Reading with the asset token from the document view (as an <img> does).
      const view = (await call('GET', `/api/documents/${document.id}`, { token: tokens.reviewer })).data
      const byToken = await call('GET', `${assetUrl}?access=${encodeURIComponent(view.assetToken)}`)
      assert.equal(byToken.status, 200)
      assert.ok(byToken.data.equals(PNG))
      assert.equal(byToken.headers.get('cache-control'), 'private, max-age=3600')
      const sign = (claims, options = {}) =>
        jwt.sign(claims, process.env.JWT_SECRET, { issuer: 'psc-app2', audience: 'psc-app2-asset', expiresIn: '1h', ...options })
      const withToken = (token) => call('GET', `${assetUrl}?access=${encodeURIComponent(token)}`)
      const reviewerId = jwt.decode(view.assetToken).sub
      assert.equal((await withToken(sign({ sub: reviewerId, doc: document.id }, { expiresIn: -10 }))).status, 401, 'expired')
      assert.equal((await withToken(sign({ sub: reviewerId, doc: globalThis.crypto.randomUUID() }))).status, 403, 'wrong doc')
      assert.equal((await withToken(sign({ sub: reviewerId, doc: document.id }, { audience: 'psc-app2-web' }))).status, 401, 'session audience')
      assert.equal((await withToken(tokens.reviewer)).status, 401, 'a session token is not an asset token')
      assert.equal((await withToken('garbage')).status, 401)
      const outsiderView = jwt.decode(tokens.outsider).sub
      assert.equal((await withToken(sign({ sub: outsiderView, doc: document.id }))).status, 403, 'outsider')
      await db.pool.query('UPDATE users SET active=FALSE WHERE id=$1', [reviewerId])
      assert.equal((await withToken(view.assetToken)).status, 401, 'inactive user')

      // Locked: no uploads, reading still works.
      await lock(document.entity_id)
      assert.equal((await call('POST', url, { token: tokens.owner, raw: PNG, type: 'image/png' })).status, 409)
      assert.equal((await call('POST', url, { token: tokens.member, raw: PNG, type: 'image/png' })).status, 403)
      assert.equal((await call('GET', assetUrl, { token: tokens.owner })).status, 200)
    })

    await t.test('invalid document ids are 404 on every live route', async () => {
      const { tokens } = await setup()
      for (const [method, url] of [
        ['PATCH', `/api/documents/bad/sections/${globalThis.crypto.randomUUID()}`],
        ['POST', '/api/documents/bad/template-change'],
        ['GET', '/api/documents/bad/snapshots'],
        ['POST', '/api/documents/bad/snapshots'],
        ['POST', `/api/documents/bad/snapshots/${globalThis.crypto.randomUUID()}/restore`],
        ['POST', '/api/documents/bad/submit-snapshot'],
        ['GET', `/api/documents/bad/assets/${globalThis.crypto.randomUUID()}`],
      ]) {
        const result = await call(method, url, { token: tokens.owner, body: method === 'GET' ? undefined : {} })
        assert.equal(result.status, 404, `${method} ${url}`)
      }
      // A well-formed id that is not a live document: 404 too.
      const missing = globalThis.crypto.randomUUID()
      assert.equal((await call('GET', `/api/documents/${missing}/snapshots`, { token: tokens.owner })).status, 404)
      assert.equal((await call('POST', `/api/documents/${missing}/submit-snapshot`, { token: tokens.owner })).status, 404)
    })
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
    await appPool?.end().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
