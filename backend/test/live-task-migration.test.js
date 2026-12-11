import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

// Task 11: task reports written before live documents become live documents, with a migration
// snapshot holding the original and a text check.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a migrated figure')])
const PNG_DATA = `data:image/png;base64,${PNG.toString('base64')}`

const sectionsOf = (json) =>
  json.content.map((section) => {
    const [title, ...body] = section.content
    const text = (node) => (node.text ?? '') + (node.content ?? []).map(text).join(' ')
    return { title: text(title).trim(), text: body.map(text).join(' ').replace(/\s+/g, ' ').trim() }
  })

test('task report content migration', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'app2-live-task-migration-'))
  const diagnosticsDir = path.join(uploadDir, 'diagnostics')
  process.env.UPLOAD_DIR = uploadDir
  let appPool
  let server
  try {
    const { default: app } = await import('../src/app.js')
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    const migration = await import('../src/live-documents/task-report-migration.js')
    const service = await import('../src/live-documents/document-service.js')
    const { htmlToJson } = await import('../src/live-documents/render.js')
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => {
      server.once('listening', resolve)
      server.once('error', reject)
    })
    const base = `http://127.0.0.1:${server.address().port}`

    const users = await seedUsers(db.pool)
    const { assignmentId } = await seedTask(db.pool, users)
    const task = async (columns) => {
      const names = Object.keys(columns)
      const { rows } = await db.pool.query(
        `INSERT INTO assignment_tasks(assignment_id, title, owner_id, reviewer_id, created_by, status, ${names.join(', ')})
         VALUES ($1, $2, $3, $4, $3, 'In Progress', ${names.map((_, index) => `$${index + 5}`).join(', ')}) RETURNING id`,
        [assignmentId, `Legacy task ${names.join(' ')}`, users.owner.id, users.reviewer.id, ...Object.values(columns)],
      )
      return rows[0].id
    }
    const documentOf = async (taskId) =>
      (await db.pool.query("SELECT d.*, s.content_json, s.html AS state_html FROM documents d JOIN document_state s ON s.document_id=d.id WHERE d.kind='task_report' AND d.entity_id=$1", [taskId])).rows[0]
    const snapshotsOf = async (documentId) =>
      (await db.pool.query('SELECT id, number, reason, html, note FROM document_snapshots WHERE document_id=$1 ORDER BY number', [documentId])).rows
    const counts = async () =>
      (await db.pool.query('SELECT (SELECT count(*) FROM documents)::int AS documents, (SELECT count(*) FROM document_snapshots)::int AS snapshots, (SELECT count(*) FROM document_assets)::int AS assets')).rows[0]

    await t.test('a fixed-column task gives one section per filled column, in order, with its exact text', async () => {
      const taskId = await task({
        report_mode: 'structured',
        contribution_next_actions: 'Brief the committee.',
        contribution_challenges: 'Two regions sent no data.',
        contribution_recommendations: '<p>Adopt the <strong>revised</strong> scheme.</p><ul><li>Phase one</li><li>Phase two</li></ul>',
        contribution_findings: 'Line one of the findings.\nLine two of the findings.',
        evidence_reviewed: 'Payroll records 2025.',
        contribution_summary: 'Reviewed the allowance policy.',
      })
      const outcome = await migration.migrateTaskReport(taskId)
      assert.equal(outcome.status, 'created')
      assert.deepEqual(outcome.problems, [])
      const document = await documentOf(taskId)
      assert.deepEqual(sectionsOf(document.content_json), [
        { title: 'Work completed', text: 'Reviewed the allowance policy.' },
        { title: 'Evidence reviewed', text: 'Payroll records 2025.' },
        { title: 'Findings', text: 'Line one of the findings. Line two of the findings.' },
        { title: 'Recommendations', text: 'Adopt the revised scheme. Phase one Phase two' },
        { title: 'Challenges or limitations', text: 'Two regions sent no data.' },
        { title: 'Next actions', text: 'Brief the committee.' },
      ])
      assert.match(document.state_html, /<strong>revised<\/strong>/)
      assert.equal(document.locked, false)
      assert.equal(document.owner_id, users.owner.id)
      const [snapshot] = await snapshotsOf(document.id)
      assert.equal(snapshot.reason, 'migration')
      assert.equal(snapshot.note, null)
      assert.match(snapshot.html, /<h2>Work completed<\/h2><p>Reviewed the allowance policy\.<\/p>/)
    })

    await t.test('a field the old editor left empty (<p><br></p>) is not a section', async () => {
      const oneFilled = await task({
        report_mode: 'structured',
        contribution_summary: '<p><br></p>',
        contribution_findings: '<p>The only finding.</p>',
        contribution_next_actions: '<p></p>',
      })
      assert.equal((await migration.migrateTaskReport(oneFilled)).status, 'created')
      assert.deepEqual(sectionsOf((await documentOf(oneFilled)).content_json), [{ title: 'Findings', text: 'The only finding.' }])
      const allEmpty = await task({ report_mode: 'structured', contribution_summary: '<p><br></p>', evidence_reviewed: ' <p></p> ' })
      assert.equal((await migration.migrateTaskReport(allEmpty)).status, 'none')
      assert.equal(await documentOf(allEmpty), undefined)
    })

    await t.test('a blank-mode report is split at its h1/h2 headings', async () => {
      const three = await task({
        report_mode: 'blank',
        blank_content: '<h1>Background</h1><p>Why this task.</p><h2>Method</h2><p>How.</p><h3>Detail</h3><p>Sub step.</p><h2>Results</h2><p>What we found.</p>',
      })
      await migration.migrateTaskReport(three)
      assert.deepEqual(sectionsOf((await documentOf(three)).content_json), [
        { title: 'Background', text: 'Why this task.' },
        { title: 'Method', text: 'How. Detail Sub step.' },
        { title: 'Results', text: 'What we found.' },
      ])

      const leading = await task({ report_mode: 'blank', blank_content: '<div><p>Opening words.</p><h2>Findings</h2><p>Found.</p></div>' })
      await migration.migrateTaskReport(leading)
      assert.deepEqual(sectionsOf((await documentOf(leading)).content_json), [
        { title: '', text: 'Opening words.' },
        { title: 'Findings', text: 'Found.' },
      ])
    })

    await t.test('a base64 image becomes one asset, stored once, linked from the document', async () => {
      const taskId = await task({ report_mode: 'blank', blank_content: `<h2>Figures</h2><p>See:</p><img src="${PNG_DATA}" alt="Chart"><img src="${PNG_DATA}">` })
      const outcome = await migration.migrateTaskReport(taskId)
      assert.deepEqual(outcome.problems, [])
      const document = await documentOf(taskId)
      const assets = (await db.pool.query('SELECT id, mime_type, bytes, sha256 FROM document_assets WHERE document_id=$1', [document.id])).rows
      assert.equal(assets.length, 1)
      assert.equal(assets[0].mime_type, 'image/png')
      assert.equal(Number(assets[0].bytes), PNG.length)
      const stored = await fs.readFile(path.join(uploadDir, 'documents', document.id, assets[0].sha256))
      assert.ok(stored.equals(PNG))
      const link = `/api/documents/${document.id}/assets/${assets[0].id}`
      assert.equal(document.state_html.split(link).length - 1, 2)
      assert.doesNotMatch(document.state_html, /data:/)
      // The original, with its base64 images, is the migration version.
      assert.ok((await snapshotsOf(document.id))[0].html.includes(PNG_DATA))
    })

    await t.test('content the editor cannot hold is flagged, noted on the version, and the original kept', async () => {
      const original = '<h2>Annex</h2><p>Scanned map:</p><img src="http://intranet.example/map.png" alt="Map">'
      const taskId = await task({ report_mode: 'blank', blank_content: original })
      const outcome = await migration.migrateTaskReport(taskId)
      assert.equal(outcome.status, 'created')
      assert.deepEqual(outcome.problems, [{ kind: 'images', lost: 1 }])
      const document = await documentOf(taskId)
      assert.deepEqual(sectionsOf(document.content_json), [{ title: 'Annex', text: 'Scanned map:' }])
      const [snapshot] = await snapshotsOf(document.id)
      assert.equal(snapshot.html, original)
      assert.match(snapshot.note, /^migration_flag: 1 image\(s\) could not be kept/)
    })

    await t.test('the text check finds lost words', () => {
      const source = '<section data-report-section><h2 data-section-title>Findings</h2><p>Every word counts here.</p></section>'
      assert.equal(migration.verifyConversion(source, htmlToJson(source)), null)
      const lossy = htmlToJson('<section data-report-section><h2 data-section-title>Findings</h2><p>Every word here.</p></section>')
      const difference = migration.verifyConversion(source, lossy)
      assert.ok(difference)
      assert.equal(difference.firstDifferenceAt, 'FindingsEveryword'.length)
    })

    await t.test('a submitted report becomes a locked document', async () => {
      const taskId = await task({ report_mode: 'structured', contribution_summary: 'Submitted text.', contribution_status: 'Ready for Integration' })
      await migration.migrateTaskReport(taskId)
      assert.equal((await documentOf(taskId)).locked, true)
    })

    await t.test('the CLI run: the dry run writes nothing, --apply creates, a second --apply creates nothing', async () => {
      const plain = await task({ report_mode: 'structured', contribution_findings: 'Dry run findings.' })
      const flagged = await task({ report_mode: 'blank', blank_content: '<p>Before.</p><img src="http://intranet.example/x.png">' })
      await task({ report_mode: 'structured' }) // no content: not a candidate
      const before = await counts()

      const dry = await migration.runTaskReportMigration({ apply: false, diagnosticsDir })
      assert.equal(dry.candidates, 2)
      assert.equal(dry.created, 0)
      assert.deepEqual(dry.flagged.map((entry) => entry.taskId), [flagged])
      assert.deepEqual(await counts(), before, 'the dry run writes nothing')

      const applied = await migration.runTaskReportMigration({ apply: true, diagnosticsDir, now: new Date('2026-12-08T10:00:00Z') })
      assert.equal(applied.created, 2)
      assert.deepEqual(applied.failed, [])
      assert.ok(await documentOf(plain))
      const diagnostics = JSON.parse(await fs.readFile(applied.diagnosticsFile, 'utf8'))
      assert.equal(path.basename(applied.diagnosticsFile), 'task-report-migration-2026-12-08T10-00-00-000Z.json')
      assert.deepEqual(diagnostics.flagged.map((entry) => entry.taskId), [flagged])

      const again = await migration.runTaskReportMigration({ apply: true, diagnosticsDir })
      assert.equal(again.candidates, 0)
      assert.equal(again.created, 0)
    })

    await t.test('opening a report the migration has not reached yet starts from its content', async () => {
      const taskId = await task({ report_mode: 'structured', contribution_summary: 'Written in the old editor.' })
      const opened = await service.getOrCreateTaskReportDocument({ id: users.owner.id, role: users.owner.role }, assignmentId, taskId)
      const document = await documentOf(taskId)
      assert.equal(opened.id, document.id)
      assert.deepEqual(sectionsOf(document.content_json), [{ title: 'Work completed', text: 'Written in the old editor.' }])
      assert.deepEqual((await snapshotsOf(document.id)).map((snapshot) => snapshot.reason), ['migration'])
      // A task with nothing written starts blank, as before.
      const empty = await task({ report_mode: 'structured' })
      await service.getOrCreateTaskReportDocument({ id: users.owner.id, role: users.owner.role }, assignmentId, empty)
      assert.deepEqual(await snapshotsOf((await documentOf(empty)).id), [])
    })

    await t.test('a version is sanitised when read: the original HTML is shown safely', async () => {
      const taskId = await task({ report_mode: 'blank', blank_content: '<h2>Notes</h2><p onclick="alert(1)">Kept text<script>alert(2)</script></p>' })
      await migration.migrateTaskReport(taskId)
      const document = await documentOf(taskId)
      const [snapshot] = await snapshotsOf(document.id)
      const { rows } = await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [users.owner.id])
      const response = await fetch(`${base}/api/documents/${document.id}/snapshots/${snapshot.id}`, { headers: { Authorization: `Bearer ${createToken(rows[0])}` } })
      assert.equal(response.status, 200)
      const { html } = await response.json()
      assert.match(html, /Kept text/)
      assert.doesNotMatch(html, /onclick|<script|alert\(2\)/)
    })
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
    await appPool?.end().catch(() => {})
    await db.drop()
    await fs.rm(uploadDir, { recursive: true, force: true })
  }
})
