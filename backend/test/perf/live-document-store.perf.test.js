// Review Focus 3: storing a 2 MB, 40-section document stays under one second.
// Timing check, so it runs on its own (`npm run test:perf`), not in the parallel `npm test`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from '../support/live-db.js'
import { doc, editedState, section, storedState } from '../support/live-doc-states.js'

test('storeDocumentState of a 2 MB, 40-section document takes under 1000 ms', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  let appPool
  try {
    ;({ db: appPool } = await import('../../src/db.js'))
    const service = await import('../../src/live-documents/document-service.js')
    const users = await seedUsers(db.pool)
    const { assignmentId, taskId } = await seedTask(db.pool, users)
    const document = await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId)
    const nextState = async (json) => editedState(await storedState(db.pool, document.id), json)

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
    await service.storeDocumentState(document.id, await nextState(doc(section(null, 'Warm', 'up'))), [users.owner.id])
    // Best of three: the budget is the cost of the work, not of other processes sharing the machine.
    const timings = []
    let state
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      state = await nextState(bigDocument(attempt))
      const started = performance.now()
      await service.storeDocumentState(document.id, state, [users.owner.id])
      timings.push(Math.round(performance.now() - started))
    }
    t.diagnostic(`storeDocumentState: ${timings.join(', ')} ms`)
    assert.ok(Math.min(...timings) < 1000, `took ${timings.join(', ')} ms`)
    const stored = await db.pool.query('SELECT content_text FROM document_state WHERE document_id=$1', [document.id])
    assert.match(stored.rows[0].content_text, /Attempt 3/)
    // Merging keeps deleted content collected: the stored state does not grow with each store.
    assert.ok((await storedState(db.pool, document.id)).length < state.length * 1.1, 'stored state stays compact')
    const count = await db.pool.query(
      'SELECT count(*)::int n FROM document_sections WHERE document_id=$1 AND removed_at IS NULL',
      [document.id],
    )
    assert.equal(count.rows[0].n, 40)
  } finally {
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
