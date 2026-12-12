import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'
import { doc, editedState, section, storedState } from './support/live-doc-states.js'

const LONG = 'The county registry cut waiting times by a third after the queue system was introduced. '

// One database per file: db.js creates its pool when first imported.
test('assignment reports on live documents', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-assignment-'))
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
    const { migrateAssignmentReport, runAssignmentReportMigration } = await import('../src/live-documents/assignment-report-migration.js')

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

    // owner: report author and Assignment Lead; member: Contributor who owns a section;
    // helper: Contributor with no section; reviewer: assignment Reviewer; outsider: no access.
    const setup = async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId } = await seedTask(db.pool, users)
      const helper = (
        await db.pool.query(
          `INSERT INTO users(name, email, password_hash, role, division, must_change_password)
           VALUES ('Test helper', $1, 'x', 'Researcher', 'Test Division', FALSE) RETURNING id, role`,
          [`helper.${globalThis.crypto.randomUUID().slice(0, 6)}@example.test`],
        )
      ).rows[0]
      await db.pool.query("INSERT INTO assignment_members(assignment_id, user_id, member_role) VALUES ($1, $2, 'Contributor')", [assignmentId, helper.id])
      users.helper = { ...helper, name: 'Test helper' }
      const key = `assignment-test-${globalThis.crypto.randomUUID().slice(0, 8)}`
      const template = (
        await db.pool.query(
          `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
           VALUES ($1, 'Assignment test template', 'Assignment', $2, 'Approved') RETURNING id`,
          [key, JSON.stringify([{ key: 'summary', title: 'Summary' }, { key: 'findings', title: 'Findings' }])],
        )
      ).rows[0]
      const report = (
        await db.pool.query(
          `INSERT INTO generated_documents(template_id, template_version, context, context_id, title, reference, created_by)
           VALUES ($1, 1, 'Assignment', $2, 'County delivery report', $3, $4) RETURNING *`,
          [template.id, assignmentId, `ASG-${key.slice(-8)}`, users.owner.id],
        )
      ).rows[0]
      const sections = {}
      for (const [order, sectionKey, title, content, ownerId, status] of [
        [1, 'summary', 'Summary', `<p>${LONG}</p>`, null, 'In Progress'],
        [2, 'findings', 'Findings', 'Plain text findings\nSecond line', users.member.id, 'Ready'],
      ]) {
        sections[sectionKey] = (
          await db.pool.query(
            `INSERT INTO generated_document_sections(document_id, section_key, title, section_order, content, owner_id, section_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [report.id, sectionKey, title, order, content, ownerId, status],
          )
        ).rows[0].id
      }
      const tokens = {}
      for (const role of Object.keys(users)) tokens[role] = await tokenFor(users[role])
      return { users, tokens, assignmentId, report, sections, templateId: template.id }
    }
    const open = (reportId, token) => call('POST', `/api/assignment-reports/${reportId}/report-document`, { token, body: {} })

    await t.test('opening creates the document from the stored sections, once', async () => {
      const { tokens, report, sections, users } = await setup()
      const first = await open(report.id, tokens.owner)
      assert.equal(first.status, 201)
      assert.equal(first.data.kind, 'assignment_report')
      assert.deepEqual(first.data.sections.map((item) => item.id), [sections.summary, sections.findings])
      assert.deepEqual(first.data.sections.map((item) => item.title), ['Summary', 'Findings'])
      const findings = first.data.sections.find((item) => item.id === sections.findings)
      assert.equal(findings.ownerId, users.member.id)
      assert.equal(findings.status, 'Ready')
      const again = await open(report.id, tokens.member)
      assert.equal(again.status, 200)
      assert.equal(again.data.id, first.data.id)

      const state = (await db.pool.query('SELECT content_text, html FROM document_state WHERE document_id=$1', [first.data.id])).rows[0]
      assert.match(state.content_text, /county registry/)
      assert.match(state.content_text, /Second line/)
      assert.match(state.html, new RegExp(`data-section-id="${sections.findings}"`))
      assert.match(state.html, /data-template-key="findings"/)
      const snapshots = (await db.pool.query('SELECT reason, html, note FROM document_snapshots WHERE document_id=$1', [first.data.id])).rows
      assert.equal(snapshots.length, 1)
      assert.equal(snapshots[0].reason, 'migration')
      assert.match(snapshots[0].html, /Plain text findings/)
      assert.equal(snapshots[0].note, null)
      assert.equal((await migrateAssignmentReport(report.id)).status, 'exists')
    })

    await t.test('who may edit, read or open the report', async () => {
      const { tokens, report, users } = await setup()
      const { data } = await open(report.id, tokens.member)
      const expected = { owner: 'edit', manager: 'edit', member: 'edit', helper: 'read', reviewer: 'read', outsider: 'none' }
      for (const [role, access] of Object.entries(expected)) {
        assert.equal(await service.documentAccess(users[role], data.id), access, role)
      }
      assert.equal((await open(report.id, tokens.outsider)).status, 403)
      const documentRow = (await db.pool.query('SELECT * FROM documents WHERE id=$1', [data.id])).rows[0]
      assert.equal(documentRow.owner_id, users.owner.id)
      assert.equal(await service.isReportOwnerOrManager(users.owner, documentRow), true)
      assert.equal(await service.isReportOwnerOrManager(users.manager, documentRow), true)
      assert.equal(await service.isReportOwnerOrManager(users.member, documentRow), false)

      // A section owner set in the live editor may edit too, and the stored section follows.
      const helperSection = data.sections[0].id
      const assigned = await call('PATCH', `/api/documents/${data.id}/sections/${helperSection}`, { token: tokens.owner, body: { ownerId: users.helper.id } })
      assert.equal(assigned.status, 200)
      assert.equal(await service.documentAccess(users.helper, data.id), 'edit')
      const stored = (await db.pool.query('SELECT owner_id FROM generated_document_sections WHERE id=$1', [helperSection])).rows[0]
      assert.equal(stored.owner_id, users.helper.id)
      const refused = await call('PATCH', `/api/documents/${data.id}/sections/${helperSection}`, { token: tokens.owner, body: { ownerId: users.outsider.id } })
      assert.equal(refused.status, 422)
    })

    await t.test('the report status locks and unlocks the document', async () => {
      const { tokens, report, users } = await setup()
      const { data } = await open(report.id, tokens.owner)
      await db.pool.query("UPDATE generated_documents SET status='Submitted' WHERE id=$1", [report.id])
      assert.equal((await db.pool.query('SELECT locked FROM documents WHERE id=$1', [data.id])).rows[0].locked, true)
      assert.equal(await service.documentAccess(users.owner, data.id), 'read')
      await db.pool.query("UPDATE generated_documents SET status='Changes Requested' WHERE id=$1", [report.id])
      assert.equal((await db.pool.query('SELECT locked FROM documents WHERE id=$1', [data.id])).rows[0].locked, false)
      assert.equal(await service.documentAccess(users.owner, data.id), 'edit')
    })

    await t.test('the old section save refuses once the report is live', async () => {
      const { tokens, report, sections } = await setup()
      await open(report.id, tokens.owner)
      const saved = await call('PATCH', `/api/generated-documents/${report.id}/sections/${sections.summary}`, {
        token: tokens.owner,
        body: { content: '<p>old editor</p>', completion: 50 },
      })
      assert.equal(saved.status, 409)
      assert.equal(saved.data.code, 'LIVE_DOCUMENT')
    })

    await t.test('a draft export is made from the live report, not the old section table', async () => {
      const { tokens, report, sections, users } = await setup()
      const { data } = await open(report.id, tokens.owner)
      const edited = editedState(await storedState(db.pool, data.id), doc(section(sections.findings, 'Findings', `${LONG}Typed after a template change.`)))
      await service.storeDocumentState(data.id, edited, [users.owner.id])
      const exported = await call('GET', `/api/generated-documents/${report.id}/export?format=doc`, { token: tokens.owner })
      assert.equal(exported.status, 200)
      assert.match(new TextDecoder().decode(exported.data), /Typed after a template change/)
    })

    await t.test('submit writes the live sections back, locks the report and keeps a submit snapshot', async () => {
      const { tokens, report, sections, users } = await setup()
      const { data } = await open(report.id, tokens.owner)
      const edited = editedState(
        await storedState(db.pool, data.id),
        doc(
          section(sections.findings, 'Findings, revised', `${LONG}Revised live findings.`),
          section(null, 'Recommendations', 'Added in the live editor.'),
        ),
      )
      await service.storeDocumentState(data.id, edited, [users.member.id])
      const submitted = await call('POST', `/api/assignment-reports/${report.id}/submit`, {
        token: tokens.owner,
        body: { reviewerId: users.reviewer.id, comments: 'Please review' },
      })
      assert.equal(submitted.status, 200, JSON.stringify(submitted.data))
      assert.equal(submitted.data.status, 'Submitted')
      const rows = (
        await db.pool.query('SELECT id, title, section_order, content FROM generated_document_sections WHERE document_id=$1 ORDER BY section_order', [report.id])
      ).rows
      assert.deepEqual(rows.map((row) => row.title), ['Findings, revised', 'Recommendations'])
      assert.equal(rows[0].id, sections.findings)
      assert.match(rows[0].content, /Revised live findings/)
      assert.match(rows[1].content, /Added in the live editor/)
      assert.equal(rows.some((row) => row.id === sections.summary), false)
      const version = (await db.pool.query('SELECT sections FROM generated_document_versions WHERE document_id=$1', [report.id])).rows[0]
      assert.match(JSON.stringify(version.sections), /Revised live findings/)
      assert.equal((await db.pool.query('SELECT locked FROM documents WHERE id=$1', [data.id])).rows[0].locked, true)
      const reasons = (await db.pool.query('SELECT reason FROM document_snapshots WHERE document_id=$1 ORDER BY number', [data.id])).rows.map((row) => row.reason)
      assert.deepEqual(reasons, ['migration', 'submit'])
      // The reviewer reads the submitted content in the live document too.
      assert.equal(await service.documentAccess(users.reviewer, data.id), 'read')
      const exported = await call('GET', `/api/documents/${data.id}/export?format=docx`, { token: tokens.reviewer })
      assert.equal(exported.status, 200)
    })

    await t.test('template change takes approved assignment templates and records it on the report', async () => {
      const { tokens, report, users } = await setup()
      const { data } = await open(report.id, tokens.owner)
      const makeTemplate = async (key, status = 'Approved') =>
        (
          await db.pool.query(
            `INSERT INTO document_templates(template_key, name, context, sections, governance_status)
             VALUES ($1, $1, 'Assignment', '[{"key":"overview","title":"Overview"}]', $2) RETURNING id`,
            [key, status],
          )
        ).rows[0].id
      const taskTemplate = await makeTemplate(`task-${globalThis.crypto.randomUUID().slice(0, 8)}`)
      const refused = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.owner, body: { templateId: taskTemplate } })
      assert.equal(refused.status, 422)
      const next = await makeTemplate(`assignment-next-${globalThis.crypto.randomUUID().slice(0, 8)}`)
      const notOwner = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.member, body: { templateId: next } })
      assert.equal(notOwner.status, 403)
      const changed = await call('POST', `/api/documents/${data.id}/template-change`, { token: tokens.manager, body: { templateId: next } })
      assert.equal(changed.status, 200, JSON.stringify(changed.data))
      const stored = (await db.pool.query('SELECT template_id FROM generated_documents WHERE id=$1', [report.id])).rows[0]
      assert.equal(stored.template_id, next)
      assert.ok(users.manager)
    })

    await t.test('the migration dry-run converts without writing', async () => {
      const { report } = await setup()
      const dryRun = await runAssignmentReportMigration()
      assert.equal(dryRun.mode, 'dry-run')
      assert.ok(dryRun.candidates >= 1)
      assert.equal(dryRun.created, 0)
      assert.equal(dryRun.failed.length, 0)
      const none = await db.pool.query('SELECT 1 FROM documents WHERE entity_id=$1', [report.id])
      assert.equal(none.rowCount, 0)
    })
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    await appPool?.end?.().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
