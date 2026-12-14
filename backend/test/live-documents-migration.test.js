import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

async function withTaskDocument(fn) {
  const db = await createLiveTestDatabase()
  try {
    const users = await seedUsers(db.pool)
    const { taskId } = await seedTask(db.pool, users)
    const { rows } = await db.pool.query(
      `INSERT INTO documents(kind, entity_type, entity_id, title, owner_id, created_by)
       VALUES ('task_report', 'assignment_task', $1, 'Report', $2, $2) RETURNING id`,
      [taskId, users.owner.id],
    )
    await fn({ db, users, taskId, documentId: rows[0].id })
  } finally {
    await db.drop()
  }
}

test('task status change locks its document and notifies', async (t) => {
  if (requireLiveDb(t)) return
  await withTaskDocument(async ({ db, taskId, documentId }) => {
    const listener = new pg.Client({ connectionString: db.url })
    await listener.connect()
    try {
      const received = []
      listener.on('notification', (message) => received.push(message))
      await listener.query('LISTEN document_status')
      const before = await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])
      assert.equal(before.rows[0].locked, false)

      await db.pool.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId])
      const locked = await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])
      assert.equal(locked.rows[0].locked, true)
      await new Promise((resolve) => setTimeout(resolve, 200))
      assert.equal(received.length, 1)
      assert.equal(received[0].channel, 'document_status')
      assert.equal(received[0].payload, documentId)

      await db.pool.query("UPDATE assignment_tasks SET contribution_status='Draft' WHERE id=$1", [taskId])
      const unlocked = await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])
      assert.equal(unlocked.rows[0].locked, false)

      await db.pool.query("UPDATE assignment_tasks SET status='Completed' WHERE id=$1", [taskId])
      const completed = await db.pool.query('SELECT locked FROM documents WHERE id=$1', [documentId])
      assert.equal(completed.rows[0].locked, true)
    } finally {
      await listener.end()
    }
  })
})

test('owner reassignment updates report owner', async (t) => {
  if (requireLiveDb(t)) return
  await withTaskDocument(async ({ db, users, taskId, documentId }) => {
    await db.pool.query('UPDATE assignment_tasks SET owner_id=$1 WHERE id=$2', [users.member.id, taskId])
    const { rows } = await db.pool.query('SELECT owner_id FROM documents WHERE id=$1', [documentId])
    assert.equal(rows[0].owner_id, users.member.id)
  })
})

test('duplicate document for one task is refused', async (t) => {
  if (requireLiveDb(t)) return
  await withTaskDocument(async ({ db, users, taskId }) => {
    await assert.rejects(
      db.pool.query(
        `INSERT INTO documents(kind, entity_type, entity_id, title, owner_id, created_by)
         VALUES ('task_report', 'assignment_task', $1, 'Again', $2, $2)`,
        [taskId, users.owner.id],
      ),
      (error) => error.code === '23505',
    )
  })
})
