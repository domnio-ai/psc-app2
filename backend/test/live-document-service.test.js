import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { YDOC_FIELD, jsonToYdocState } from '../src/live-documents/render.js'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

/**
 * A collaborator's next state: `previous` with its content replaced by `json`, sharing its
 * history as an editor connected to the collab server would (states are merged on store).
 */
const editedState = (previous, json) => {
  const ydoc = new Y.Doc()
  const source = new Y.Doc()
  try {
    Y.applyUpdate(ydoc, previous)
    Y.applyUpdate(source, jsonToYdocState(json))
    const fragment = ydoc.getXmlFragment(YDOC_FIELD)
    ydoc.transact(() => {
      fragment.delete(0, fragment.length)
      fragment.insert(0, source.getXmlFragment(YDOC_FIELD).toArray().map((node) => node.clone()))
    })
    return Y.encodeStateAsUpdate(ydoc)
  } finally {
    ydoc.destroy()
    source.destroy()
  }
}

const text = (value) => ({ type: 'text', text: value })
const section = (sectionId, title, ...paragraphs) => ({
  type: 'reportSection',
  attrs: { sectionId, templateKey: null },
  content: [
    { type: 'sectionTitle', content: [text(title)] },
    ...paragraphs.map((value) => ({ type: 'paragraph', content: [text(value)] })),
  ],
})
const doc = (...content) => ({ type: 'doc', content })

// One database per file: db.js creates its pool when first imported.
test('live document service', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  let appPool
  try {
    ;({ db: appPool } = await import('../src/db.js'))
    const service = await import('../src/live-documents/document-service.js')
    const setup = async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      const document = await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId)
      return { users, assignmentId, taskId, document }
    }
    const storedState = async (documentId) =>
      new Uint8Array((await db.pool.query('SELECT ydoc FROM document_state WHERE document_id=$1', [documentId])).rows[0].ydoc)
    const nextState = async (documentId, json) => editedState(await storedState(documentId), json)
    const storedText = async (documentId) =>
      (await db.pool.query('SELECT content_text FROM document_state WHERE document_id=$1', [documentId])).rows[0].content_text

    await t.test('an older state stored after a newer one does not undo the newer', async () => {
      const { users, document } = await setup()
      const id = globalThis.crypto.randomUUID()
      const older = await nextState(document.id, doc(section(id, 'Notes', 'first draft')))
      const newer = editedState(older, doc(section(id, 'Notes', 'first draft'), section(null, 'More', 'newer words')))
      await service.storeDocumentState(document.id, newer, [users.owner.id])
      await service.storeDocumentState(document.id, older, [users.owner.id])
      const text = await storedText(document.id)
      assert.match(text, /newer words/)
      assert.match(text, /first draft/)
      const sections = await db.pool.query(
        'SELECT count(*)::int n FROM document_sections WHERE document_id=$1 AND removed_at IS NULL',
        [document.id],
      )
      assert.equal(sections.rows[0].n, 2)

      // Overlapping stores of one document (debounced store and disconnect store) keep both edits.
      const base = await storedState(document.id)
      const left = editedState(base, doc(section(id, 'Notes', 'first draft'), section(null, 'More', 'newer words'), section(null, 'Left', 'left edit')))
      const right = editedState(base, doc(section(id, 'Notes', 'first draft right edit'), section(null, 'More', 'newer words')))
      await Promise.all([
        service.storeDocumentState(document.id, left, [users.owner.id]),
        service.storeDocumentState(document.id, right, [users.manager.id]),
      ])
      const both = await storedText(document.id)
      assert.match(both, /left edit/)
      assert.match(both, /right edit/)
    })

    await t.test('invalid or unknown editor ids never block the store', async () => {
      const { users, document } = await setup()
      const state = await nextState(document.id, doc(section(null, 'Notes', 'kept despite bad ids')))
      await service.storeDocumentState(document.id, state, ['not-a-uuid', globalThis.crypto.randomUUID(), users.owner.id, null])
      assert.match(await storedText(document.id), /kept despite bad ids/)
      const log = await db.pool.query('SELECT user_id FROM document_edit_log WHERE document_id=$1', [document.id])
      assert.deepEqual(log.rows.map((row) => row.user_id), [users.owner.id])
      const updatedBy = await db.pool.query('SELECT updated_by FROM document_state WHERE document_id=$1', [document.id])
      assert.equal(updatedBy.rows[0].updated_by, users.owner.id)
    })

    await t.test('a failed periodic snapshot is logged and the store still resolves', async (st) => {
      const { users, document } = await setup()
      await db.pool.query("UPDATE documents SET created_at=NOW()-interval '31 minutes' WHERE id=$1", [document.id])
      await db.pool.query(`CREATE OR REPLACE FUNCTION live_test_refuse_snapshot() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'snapshot refused for test'; END; $$ LANGUAGE plpgsql`)
      await db.pool.query(`CREATE TRIGGER live_test_refuse_snapshot BEFORE INSERT ON document_snapshots
        FOR EACH ROW WHEN (NEW.document_id = '${document.id}') EXECUTE FUNCTION live_test_refuse_snapshot()`)
      const logged = st.mock.method(console, 'error', () => {})
      try {
        const state = await nextState(document.id, doc(section(null, 'Notes', 'committed anyway')))
        await service.storeDocumentState(document.id, state, [users.owner.id])
      } finally {
        await db.pool.query('DROP TRIGGER live_test_refuse_snapshot ON document_snapshots')
      }
      assert.match(await storedText(document.id), /committed anyway/)
      assert.equal(logged.mock.callCount(), 1)
      assert.match(String(logged.mock.calls[0].arguments[0]), new RegExp(document.id))
      assert.match(String(logged.mock.calls[0].arguments[1]?.message), /snapshot refused for test/)
    })

    await t.test('a task submitted while its document is being created yields a locked document', async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      const submitter = await db.pool.connect()
      try {
        await submitter.query('BEGIN')
        await submitter.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId])
        // The service reads the task as Draft (uncommitted submit) and starts creating the document.
        const creating = service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId)
        await new Promise((resolve) => setTimeout(resolve, 300))
        await submitter.query('COMMIT')
        const created = await creating
        const { rows } = await db.pool.query('SELECT locked FROM documents WHERE id=$1', [created.id])
        assert.equal(rows[0].locked, true)
        assert.equal(await service.documentAccess(users.owner, created.id), 'read')
      } finally {
        await submitter.query('ROLLBACK').catch(() => {})
        submitter.release()
      }
    })

    await t.test('access matrix for a task report', async () => {
      const { users, document } = await setup()
      assert.equal(await service.documentAccess(users.owner, document.id), 'edit')
      assert.equal(await service.documentAccess(users.manager, document.id), 'edit')
      assert.equal(await service.documentAccess(users.reviewer, document.id), 'read')
      assert.equal(await service.documentAccess(users.member, document.id), 'read')
      assert.equal(await service.documentAccess(users.outsider, document.id), 'none')
      assert.equal(await service.isReportOwnerOrManager(users.owner, document), true)
      assert.equal(await service.isReportOwnerOrManager(users.manager, document), true)
      assert.equal(await service.isReportOwnerOrManager(users.reviewer, document), false)
      assert.equal(await service.isReportOwnerOrManager(users.member, document), false)
    })

    await t.test('a submitted task report is read-only for its owner', async () => {
      const { users, taskId, document } = await setup()
      await db.pool.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId])
      assert.equal(await service.documentAccess(users.owner, document.id), 'read')
      assert.equal(await service.documentAccess(users.manager, document.id), 'read')
      assert.equal(await service.documentAccess(users.outsider, document.id), 'none')
    })

    await t.test('reassigning the task moves edit access and report ownership', async () => {
      const { users, taskId, document } = await setup()
      await db.pool.query('UPDATE assignment_tasks SET owner_id=$1 WHERE id=$2', [users.member.id, taskId])
      assert.equal(await service.documentAccess(users.owner, document.id), 'read')
      assert.equal(await service.documentAccess(users.member, document.id), 'edit')
      const { rows } = await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [document.id])
      assert.equal(rows[0].owner_id, users.member.id)
      assert.equal(await service.isReportOwnerOrManager(users.member, rows[0]), true)
      assert.equal(await service.isReportOwnerOrManager(users.owner, rows[0]), false)
    })

    await t.test('getOrCreateTaskReportDocument is idempotent and starts from the template', async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      const template = await db.pool.query(
        `INSERT INTO document_templates(template_key, name, context, sections)
         VALUES ('live-test-' || gen_random_uuid(), 'Live test template', 'Assignment', $1) RETURNING id`,
        [JSON.stringify([{ key: 'summary', title: 'Summary' }, { key: 'findings', title: 'Key Findings' }])],
      )
      const templateId = template.rows[0].id
      const first = await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId, { templateId })
      const second = await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId)
      assert.equal(second.id, first.id)
      assert.equal(first.owner_id, users.owner.id)
      assert.equal(first.template_id, templateId)
      assert.equal(first.kind, 'task_report')
      assert.equal(first.entity_type, 'assignment_task')
      const count = await db.pool.query("SELECT count(*)::int n FROM documents WHERE entity_id=$1", [taskId])
      assert.equal(count.rows[0].n, 1)
      const state = await db.pool.query('SELECT content_text, html, ydoc FROM document_state WHERE document_id=$1', [first.id])
      assert.equal(state.rowCount, 1)
      assert.match(state.rows[0].content_text, /Summary[\s\S]*Key Findings/)
      assert.ok(state.rows[0].ydoc.length > 0)
      const sections = await db.pool.query(
        'SELECT title FROM document_sections WHERE document_id=$1 AND removed_at IS NULL ORDER BY position',
        [first.id],
      )
      assert.deepEqual(sections.rows.map((row) => row.title), ['Summary', 'Key Findings'])
    })

    await t.test('only an editor may create the document; others are refused', async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      for (const key of ['reviewer', 'member', 'outsider']) {
        await assert.rejects(
          service.getOrCreateTaskReportDocument(users[key], assignmentId, taskId),
          (error) => error.statusCode === 403,
          key,
        )
      }
      const created = await service.getOrCreateTaskReportDocument(users.manager, assignmentId, taskId)
      assert.equal(created.owner_id, users.owner.id)
      assert.equal(created.created_by, users.manager.id)
      const read = await service.getOrCreateTaskReportDocument(users.reviewer, assignmentId, taskId)
      assert.equal(read.id, created.id)
      await assert.rejects(
        service.getOrCreateTaskReportDocument(users.outsider, assignmentId, taskId),
        (error) => error.statusCode === 403,
      )
      await assert.rejects(
        service.getOrCreateTaskReportDocument(users.owner, assignmentId, globalThis.crypto.randomUUID()),
        (error) => error.statusCode === 404,
      )
    })

    await t.test('storeDocumentState syncs text, sections and the edit log', async () => {
      const { users, document } = await setup()
      const [a, b, c] = [1, 2, 3].map(() => globalThis.crypto.randomUUID())
      await service.storeDocumentState(
        document.id,
        await nextState(document.id, doc(section(a, 'One', 'apple words'), section(b, 'Two', 'banana words'), section(c, 'Three', 'cherry'))),
        [users.owner.id],
      )
      await service.storeDocumentState(
        document.id,
        await nextState(document.id, doc(section(c, 'Third renamed', 'cherry typed'), section(a, 'One', 'apple words'))),
        [users.owner.id, users.manager.id],
      )
      const state = await db.pool.query(
        'SELECT content_text, html, content_json, updated_by FROM document_state WHERE document_id=$1',
        [document.id],
      )
      assert.match(state.rows[0].content_text, /cherry typed/)
      assert.match(state.rows[0].content_text, /apple words/)
      assert.doesNotMatch(state.rows[0].content_text, /banana/)
      assert.match(state.rows[0].html, /<section[^>]*data-report-section/)
      assert.equal(state.rows[0].content_json.content.length, 2)
      assert.equal(state.rows[0].updated_by, users.manager.id)

      const sections = await db.pool.query(
        'SELECT id, title, position, removed_at FROM document_sections WHERE document_id=$1 AND id = ANY($2::uuid[])',
        [document.id, [a, b, c]],
      )
      const byId = Object.fromEntries(sections.rows.map((row) => [row.id, row]))
      assert.equal(sections.rowCount, 3)
      assert.ok(byId[b].removed_at, 'vanished section is marked removed')
      assert.equal(byId[a].removed_at, null)
      assert.equal(byId[c].removed_at, null)
      assert.equal(byId[c].title, 'Third renamed')
      assert.ok(byId[c].position < byId[a].position)
      const removed = await db.pool.query(
        'SELECT count(*)::int n FROM document_sections WHERE document_id=$1 AND id = ANY($2::uuid[]) AND removed_at IS NOT NULL',
        [document.id, [a, b, c]],
      )
      assert.equal(removed.rows[0].n, 1)

      // A section that comes back is no longer removed.
      await service.storeDocumentState(
        document.id,
        await nextState(document.id, doc(section(a, 'One', 'apple'), section(b, 'Two again', 'banana back'))),
        [users.owner.id],
      )
      const back = await db.pool.query('SELECT title, removed_at FROM document_sections WHERE id=$1', [b])
      assert.equal(back.rows[0].removed_at, null)
      assert.equal(back.rows[0].title, 'Two again')

      const log = await db.pool.query(
        'SELECT user_id, edit_count FROM document_edit_log WHERE document_id=$1 ORDER BY edit_count DESC',
        [document.id],
      )
      assert.deepEqual(
        log.rows.map((row) => [row.user_id, row.edit_count]),
        [
          [users.owner.id, 3],
          [users.manager.id, 1],
        ],
      )
    })

    await t.test('createSnapshot numbers snapshots and copies the state', async () => {
      const { users, document } = await setup()
      const first = await service.createSnapshot(document.id, 'manual', users.owner.id)
      const second = await service.createSnapshot(document.id, 'submit', users.owner.id)
      assert.equal(first.number, 1)
      assert.equal(second.number, 2)
      const state = await db.pool.query('SELECT html FROM document_state WHERE document_id=$1', [document.id])
      assert.equal(second.html, state.rows[0].html)
      const stored = await db.pool.query('SELECT reason, created_by, ydoc FROM document_snapshots WHERE id=$1', [second.id])
      assert.equal(stored.rows[0].reason, 'submit')
      assert.equal(stored.rows[0].created_by, users.owner.id)
      assert.ok(stored.rows[0].ydoc.length > 0)
    })

    await t.test('a periodic snapshot is taken only after 30 minutes since the last one', async () => {
      const { users, document } = await setup()
      const store = async (word) =>
        service.storeDocumentState(document.id, await nextState(document.id, doc(section(null, 'Notes', word))), [users.owner.id])
      const periodicCount = async () =>
        (await db.pool.query("SELECT count(*)::int n FROM document_snapshots WHERE document_id=$1 AND reason='periodic'", [document.id]))
          .rows[0].n
      await service.createSnapshot(document.id, 'manual', users.owner.id)
      await store('recent')
      assert.equal(await periodicCount(), 0)
      assert.equal(await service.maybePeriodicSnapshot(document.id), false)

      await db.pool.query("UPDATE document_snapshots SET created_at=NOW()-interval '31 minutes' WHERE document_id=$1", [document.id])
      await store('later')
      assert.equal(await periodicCount(), 1)
      // The new periodic snapshot is now the latest, so nothing more is due.
      assert.equal(await service.maybePeriodicSnapshot(document.id), false)

      // Older than 30 minutes but nothing edited since: no snapshot.
      await db.pool.query("UPDATE document_snapshots SET created_at=NOW()-interval '40 minutes' WHERE document_id=$1", [document.id])
      await db.pool.query("UPDATE document_state SET updated_at=NOW()-interval '45 minutes' WHERE document_id=$1", [document.id])
      assert.equal(await service.maybePeriodicSnapshot(document.id), false)
      assert.equal(await periodicCount(), 1)
    })

    await t.test('storeDocumentState of a 2 MB, 40-section document takes under 1000 ms', async (st) => {
      const { users, document } = await setup()
      const sentence = 'The evidence reviewed supports the finding in this paragraph of the report. '
      const paragraphText = sentence.repeat(14) // about 1 KB
      // Fresh section ids each time, so every store inserts 40 sections and retires 40.
      const bigDocument = (attempt) =>
        doc(
          ...Array.from({ length: 40 }, (_, index) =>
            section(
              globalThis.crypto.randomUUID(),
              `Section ${index + 1}`,
              `Attempt ${attempt}`,
              ...Array.from({ length: 52 }, () => paragraphText),
            ),
          ),
        )
      assert.ok(JSON.stringify(bigDocument(0)).length > 2_000_000, 'fixture is at least 2 MB')
      // Warm up module-level work (schema, DOM) on a small document first.
      await service.storeDocumentState(document.id, await nextState(document.id, doc(section(null, 'Warm', 'up'))), [users.owner.id])
      // Best of three: the budget is the cost of the work, not of other test processes sharing the machine.
      const timings = []
      let state
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        state = await nextState(document.id, bigDocument(attempt))
        const started = performance.now()
        await service.storeDocumentState(document.id, state, [users.owner.id])
        timings.push(Math.round(performance.now() - started))
      }
      st.diagnostic(`storeDocumentState: ${timings.join(', ')} ms`)
      assert.ok(Math.min(...timings) < 1000, `took ${timings.join(', ')} ms`)
      const stored = await db.pool.query('SELECT content_text FROM document_state WHERE document_id=$1', [document.id])
      assert.match(stored.rows[0].content_text, /Attempt 3/)
      // Merging keeps deleted content collected: the stored state does not grow with each store.
      assert.ok((await storedState(document.id)).length < state.length * 1.1, 'stored state stays compact')
      const count = await db.pool.query(
        'SELECT count(*)::int n FROM document_sections WHERE document_id=$1 AND removed_at IS NULL',
        [document.id],
      )
      assert.equal(count.rows[0].n, 40)
    })
  } finally {
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
