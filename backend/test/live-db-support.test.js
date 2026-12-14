import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { createLiveTestDatabase, requireLiveDb, seedUsers, seedTask } from './support/live-db.js'

test('creates an isolated database with the migration ledger', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  const name = new URL(db.url).pathname.slice(1)
  try {
    const ledger = await db.pool.query('SELECT count(*)::int AS n FROM public.redesy_schema_migrations')
    assert.ok(ledger.rows[0].n > 0)

    const users = await seedUsers(db.pool)
    assert.deepEqual(Object.keys(users).sort(), ['manager', 'member', 'outsider', 'owner', 'reviewer'])
    const { assignmentId, taskId } = await seedTask(db.pool, users)
    const task = (await db.pool.query(
      'SELECT owner_id, reviewer_id, contribution_status FROM assignment_tasks WHERE id=$1 AND assignment_id=$2',
      [taskId, assignmentId],
    )).rows[0]
    assert.equal(task.owner_id, users.owner.id)
    assert.equal(task.reviewer_id, users.reviewer.id)
    assert.equal(task.contribution_status, 'Draft')
    const members = await db.pool.query('SELECT user_id FROM assignment_members WHERE assignment_id=$1', [assignmentId])
    assert.deepEqual(members.rows.map((r) => r.user_id).sort(), [users.owner.id, users.reviewer.id, users.member.id].sort())
  } finally {
    await db.drop()
  }
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_ADMIN_URL })
  await admin.connect()
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])
    assert.equal(found.rowCount, 0)
  } finally {
    await admin.end()
  }
})
