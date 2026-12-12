import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

const LONG = 'The county registry cut waiting times by a third after the queue system was introduced. '

// One database per file: db.js creates its pool when first imported.
test('research reports on live documents', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-research-'))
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
    const { runResearchReportMigration } = await import('../src/live-documents/research-report-migration.js')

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

    // owner: research lead; manager: supervises the lead; member: collaborator who owns a section;
    // helper: collaborator in the Reviewer role; reviewer: assigned formal reviewer; outsider: none.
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
      const project = (
        await db.pool.query(
          "INSERT INTO research_projects(title, lead_id, status) VALUES ($1, $2, 'Active') RETURNING *",
          [`Registry study ${globalThis.crypto.randomUUID().slice(0, 6)}`, users.owner.id],
        )
      ).rows[0]
      await db.pool.query("INSERT INTO research_collaborators(project_id, user_id, role) VALUES ($1, $2, 'Researcher'), ($1, $3, 'Reviewer')", [project.id, users.member.id, helper.id])
      await db.pool.query('INSERT INTO research_reviewers(project_id, reviewer_id, assigned_by) VALUES ($1, $2, $3)', [project.id, users.reviewer.id, users.owner.id])
      await db.pool.query(
        "INSERT INTO research_sources(project_id, source_type, title, created_by) VALUES ($1, 'Report', 'Registry annual report', $2)",
        [project.id, users.owner.id],
      )
      const sections = {}
      for (const [order, sectionKey, title, content, ownerId] of [
        [1, 'introduction', 'Introduction', `<p>${LONG}</p>`, null],
        [2, 'findings', 'Findings', '<p>Stored research findings.</p>', users.member.id],
      ]) {
        sections[sectionKey] = (
          await db.pool.query(
            `INSERT INTO research_report_sections(project_id, section_key, title, section_order, content, owner_id, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'In Progress') RETURNING id`,
            [project.id, sectionKey, title, order, content, ownerId],
          )
        ).rows[0].id
      }
      const tokens = {}
      for (const role of Object.keys(users)) tokens[role] = await tokenFor(users[role])
      return { users, tokens, project, sections }
    }
    const open = (projectId, token) => call('POST', `/api/research/${projectId}/report-document`, { token, body: {} })

    await t.test('opening creates the document from the stored sections, once', async () => {
      const { tokens, project, sections, users } = await setup()
      const first = await open(project.id, tokens.owner)
      assert.equal(first.status, 201, JSON.stringify(first.data))
      assert.equal(first.data.kind, 'research_report')
      assert.deepEqual(first.data.sections.map((item) => item.id), [sections.introduction, sections.findings])
      assert.equal(first.data.sections.find((item) => item.id === sections.findings).ownerId, users.member.id)
      const again = await open(project.id, tokens.reviewer)
      assert.equal(again.status, 200)
      assert.equal(again.data.id, first.data.id)
      const state = (await db.pool.query('SELECT content_text FROM document_state WHERE document_id=$1', [first.data.id])).rows[0]
      assert.match(state.content_text, /county registry/)
      const owner = (await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [first.data.id])).rows[0]
      assert.equal(owner.owner_id, users.owner.id)
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1', [first.data.id])).rows.map((row) => row.reason)
      assert.deepEqual(reasons, ['migration'])
    })

    await t.test('who may edit, read or not open it; section owners; the old save refuses', async () => {
      const { tokens, project, sections, users } = await setup()
      const { data } = await open(project.id, tokens.owner)
      const access = {}
      for (const role of ['owner', 'manager', 'member', 'helper', 'reviewer', 'outsider']) access[role] = await service.documentAccess(users[role], data.id)
      assert.deepEqual(access, { owner: 'edit', manager: 'edit', member: 'edit', helper: 'read', reviewer: 'read', outsider: 'none' })
      const row = (await db.pool.query('SELECT * FROM documents WHERE id=$1', [data.id])).rows[0]
      assert.equal(await service.isReportOwnerOrManager(users.manager, row), true)
      assert.equal(await service.isReportOwnerOrManager(users.member, row), false)
      assert.equal((await open(project.id, tokens.outsider)).status, 403)

      const assign = (token, ownerId) =>
        call('PATCH', `/api/documents/${data.id}/sections/${sections.introduction}`, { token, body: { ownerId } })
      assert.equal((await assign(tokens.member, users.member.id)).status, 403)
      assert.equal((await assign(tokens.owner, users.outsider.id)).status, 422)
      assert.equal((await assign(tokens.owner, users.member.id)).status, 200)
      const stored = (await db.pool.query('SELECT owner_id FROM research_report_sections WHERE id=$1', [sections.introduction])).rows[0]
      assert.equal(stored.owner_id, users.member.id)

      const oldSave = await call('PATCH', `/api/research/${project.id}/report/${sections.findings}`, { token: tokens.owner, body: { content: '<p>Old path</p>' } })
      assert.equal(oldSave.status, 409)
      assert.equal(oldSave.data.code, 'LIVE_DOCUMENT')
    })

    await t.test('submit writes the live sections back, locks the report, and changes requested unlock it', async () => {
      const { tokens, project, sections, users } = await setup()
      const { data } = await open(project.id, tokens.owner)
      const edited = editedState(
        await storedState(db.pool, data.id),
        doc(
          section(sections.findings, 'Findings', `${LONG}Revised live research findings.`),
          section(null, 'Recommendations', 'Added in the live editor.'),
        ),
      )
      await service.storeDocumentState(data.id, edited, [users.member.id])
      const submitted = await call('POST', `/api/research/${project.id}/report/submit`, {
        token: tokens.owner,
        body: { title: 'Registry study report', reviewerId: users.reviewer.id },
      })
      assert.equal(submitted.status, 201, JSON.stringify(submitted.data))
      const rows = (await db.pool.query('SELECT id, title, content FROM research_report_sections WHERE project_id=$1 ORDER BY section_order', [project.id])).rows
      assert.deepEqual(rows.map((item) => item.title), ['Findings', 'Recommendations'])
      assert.equal(rows[0].id, sections.findings)
      assert.match(rows[0].content, /Revised live research findings/)
      const version = (await db.pool.query('SELECT report_snapshot FROM research_report_versions WHERE id=$1', [submitted.data.id])).rows[0]
      assert.match(JSON.stringify(version.report_snapshot), /Added in the live editor/)
      assert.equal((await db.pool.query('SELECT locked FROM documents WHERE id=$1', [data.id])).rows[0].locked, true)
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1 ORDER BY number', [data.id])).rows.map((item) => item.reason)
      assert.deepEqual(reasons, ['migration', 'submit'])
      assert.equal(await service.documentAccess(users.owner, data.id), 'read')
      const exported = await call('GET', `/api/documents/${data.id}/export?format=docx`, { token: tokens.reviewer })
      assert.equal(exported.status, 200)

      const decided = await call('POST', `/api/research/${project.id}/report/versions/${submitted.data.id}/decision`, {
        token: tokens.reviewer,
        body: { decision: 'Changes Requested', comments: 'Expand the findings.' },
      })
      assert.equal(decided.status, 200, JSON.stringify(decided.data))
      assert.equal((await db.pool.query('SELECT locked FROM documents WHERE id=$1', [data.id])).rows[0].locked, false)
      assert.equal(await service.documentAccess(users.owner, data.id), 'edit')
    })

    await t.test('a draft PDF is made from the live report, not the old section table', async () => {
      const { tokens, project, sections, users } = await setup()
      const { data } = await open(project.id, tokens.owner)
      // The live editor does not update the old table: only the live document has the text.
      await db.pool.query("UPDATE research_report_sections SET content='' WHERE project_id=$1", [project.id])
      const edited = editedState(await storedState(db.pool, data.id), doc(section(sections.findings, 'Findings', `${LONG}Typed after a template change.`)))
      await service.storeDocumentState(data.id, edited, [users.owner.id])
      const pdf = await call('GET', `/api/research/${project.id}/report/export.pdf`, { token: tokens.owner })
      assert.equal(pdf.status, 200, JSON.stringify(pdf.data instanceof ArrayBuffer ? '' : pdf.data))
      assert.ok(pdf.data.byteLength > 1000)
    })

    await t.test('the report owner follows the research lead', async () => {
      const { tokens, project, users } = await setup()
      const { data } = await open(project.id, tokens.owner)
      await db.pool.query('UPDATE research_projects SET lead_id=$2 WHERE id=$1', [project.id, users.member.id])
      assert.equal((await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [data.id])).rows[0].owner_id, users.member.id)
    })

    await t.test('template change takes research templates only', async () => {
      const { tokens, project } = await setup()
      const { data } = await open(project.id, tokens.owner)
      const makeTemplate = async (context) =>
        (
          await db.pool.query(
            `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
             VALUES ($1, $1, $2, '[{"key":"overview","title":"Overview"}]', 'Approved') RETURNING id`,
            [`${context.toLowerCase()}-${globalThis.crypto.randomUUID().slice(0, 8)}`, context],
          )
        ).rows[0].id
      const refused = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.owner, body: { templateId: await makeTemplate('Assignment') } })
      assert.equal(refused.status, 422)
      const notOwner = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.member, body: { templateId: await makeTemplate('Research') } })
      assert.equal(notOwner.status, 403)
      const changed = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.manager, body: { templateId: await makeTemplate('Research') } })
      assert.equal(changed.status, 200, JSON.stringify(changed.data))
    })

    await t.test('the migration dry-run converts without writing', async () => {
      const { project } = await setup()
      const dryRun = await runResearchReportMigration()
      assert.equal(dryRun.mode, 'dry-run')
      assert.ok(dryRun.candidates >= 1)
      assert.equal(dryRun.created, 0)
      assert.equal(dryRun.failed.length, 0)
      assert.equal((await db.pool.query('SELECT 1 FROM documents WHERE entity_id=$1', [project.id])).rowCount, 0)
    })
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await appPool?.end?.().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
