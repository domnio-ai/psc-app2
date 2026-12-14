import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

// One database per file: db.js creates its pool when first imported.
test('owners act on their own work: a lead edits the brief, a creator protects a document', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-owner-'))
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  process.env.UPLOAD_DIR = uploadDir
  let appPool
  let server
  try {
    const { default: app } = await import('../src/app.js')
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
    const base = `http://127.0.0.1:${server.address().port}`
    const tokenFor = async (user) => {
      const { rows } = await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [user.id])
      return createToken(rows[0])
    }
    const call = async (method, url, token, body) => {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      return { status: response.status, data: await response.json().catch(() => null) }
    }
    const users = await seedUsers(db.pool)
    const { assignmentId } = await seedTask(db.pool, users)
    await db.pool.query("UPDATE assignments SET due_date=CURRENT_DATE+20, priority='High' WHERE id=$1", [assignmentId])

    await t.test('the assignment lead edits the brief text, and only the text', async () => {
      const brief = { description: 'Why we are doing this.', objective: 'Find what works.', scope: 'Three counties.', instructions: 'Use the 2026 data.', expectedOutput: 'Final Assignment Report' }
      const res = await call('PATCH', `/api/assignments/${assignmentId}/brief`, await tokenFor(users.owner), { ...brief, title: 'Renamed by the lead', priority: 'Low' })
      assert.equal(res.status, 200, JSON.stringify(res.data))
      const row = (await db.pool.query('SELECT * FROM assignments WHERE id=$1', [assignmentId])).rows[0]
      assert.equal(row.objective, 'Find what works.')
      assert.equal(row.scope, 'Three counties.')
      assert.equal(row.description, 'Why we are doing this.')
      assert.equal(row.title, 'Test assignment', 'the title stays with managers')
      assert.equal(row.priority, 'High', 'the priority stays with managers')
      assert.ok(row.due_date, 'the due date stays')
    })

    await t.test('a contributor or an outsider cannot edit the brief', async () => {
      for (const who of [users.member, users.outsider]) {
        const res = await call('PATCH', `/api/assignments/${assignmentId}/brief`, await tokenFor(who), { objective: 'Hijacked' })
        assert.equal(res.status, 403)
      }
      const row = (await db.pool.query('SELECT objective FROM assignments WHERE id=$1', [assignmentId])).rows[0]
      assert.equal(row.objective, 'Find what works.')
    })

    const documentId = (await db.pool.query(
      "INSERT INTO knowledge_items(title, category, created_by, status, document_type) VALUES ('My field notes','Research',$1,'Published','Document') RETURNING id",
      [users.owner.id],
    )).rows[0].id
    const policy = { readerScope: 'TEAM', allowDownload: false, allowCopy: false, allowPrint: true, allowLink: true, watermark: true, restrictionReason: 'Contains interview notes.', userIds: [] }

    await t.test('the creator of a document sets its protection', async () => {
      const res = await call('PUT', `/api/documents/${documentId}/protection`, await tokenFor(users.owner), policy)
      assert.equal(res.status, 200, JSON.stringify(res.data))
      const row = (await db.pool.query('SELECT reader_scope, allow_download, watermark FROM document_access_policies WHERE knowledge_id=$1', [documentId])).rows[0]
      assert.deepEqual(row, { reader_scope: 'TEAM', allow_download: false, watermark: true })
      const audited = await db.pool.query("SELECT 1 FROM audit_logs WHERE action='DOCUMENT_PROTECTION_UPDATED' AND entity_id=$1 AND user_id=$2", [documentId, users.owner.id])
      assert.equal(audited.rowCount, 1)
    })

    await t.test('someone else\'s researcher cannot change that protection', async () => {
      const res = await call('PUT', `/api/documents/${documentId}/protection`, await tokenFor(users.outsider), { ...policy, readerScope: 'INHERITED', allowDownload: true })
      assert.equal(res.status, 403)
    })

    await t.test('the creator\'s manager can still change it', async () => {
      const res = await call('PUT', `/api/documents/${documentId}/protection`, await tokenFor(users.manager), { ...policy, allowPrint: false })
      assert.equal(res.status, 200, JSON.stringify(res.data))
    })

    await t.test('the protection payload says whether the viewer may change it', async () => {
      const mine = await call('GET', `/api/documents/${documentId}/protection`, await tokenFor(users.owner))
      assert.equal(mine.status, 200)
      assert.equal(mine.data.can_edit, true)
    })
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
