// Real-database test support.
//
// Needs TEST_DATABASE_ADMIN_URL: a connection URL to the `postgres` database
// for a role with CREATEDB (e.g. postgres://user:pass@127.0.0.1:5432/postgres).
// Without it, requireLiveDb(t) skips the test.
//
//   test('...', async (t) => {
//     if (requireLiveDb(t)) return
//     const db = await createLiveTestDatabase()
//     try {
//       // App modules read config at import, so set the env BEFORE a dynamic import:
//       process.env.DATABASE_URL = db.url
//       process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789' // must be 32+ chars
//       const { query } = await import('../src/db.js')
//       ...
//     } finally { await db.drop() }
//   })
//
// Each call creates a fresh app2_test_<random> database with the production
// migration plan applied, so tests never share state.
import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import { baseline, loadProductionMigrationPlan } from '../../src/production-migration-plan.js'

const LEDGER = 'public.redesy_schema_migrations'

/** Skips the test and returns true when no admin URL is configured. */
export function requireLiveDb(t) {
  if (process.env.TEST_DATABASE_ADMIN_URL) return false
  t.skip('TEST_DATABASE_ADMIN_URL not set')
  return true
}

function withDatabase(adminUrl, name) {
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  return url.toString()
}

const PERMISSION_DENIED = '42501'
const DROP_ATTEMPTS = 6

/**
 * Drops a test database. Backends we cannot terminate (another role's, e.g. autovacuum on a fresh
 * database) are not fatal: DROP DATABASE itself stops autovacuum workers, and other sessions end
 * soon after, so the DROP is retried with a short backoff.
 */
async function dropWithRetry(client, name) {
  for (let attempt = 1; ; attempt += 1) {
    const others = await client.query('SELECT pid FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [name])
    for (const { pid } of others.rows) {
      await client.query('SELECT pg_terminate_backend($1)', [pid]).catch((error) => {
        if (error.code !== PERMISSION_DENIED) throw error
      })
    }
    try {
      await client.query(`DROP DATABASE IF EXISTS ${name}`)
      return
    } catch (error) {
      if (attempt >= DROP_ATTEMPTS) throw error
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt))
    }
  }
}

export async function createLiveTestDatabase() {
  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL
  if (!adminUrl) throw new Error('TEST_DATABASE_ADMIN_URL not set')
  const name = `app2_test_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query(`CREATE DATABASE ${name}`)
  } finally {
    await admin.end()
  }

  const url = withDatabase(adminUrl, name)
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  let dropped = false
  const drop = async () => {
    if (dropped) return
    dropped = true
    await pool.end().catch(() => {})
    const cleanup = new pg.Client({ connectionString: adminUrl })
    await cleanup.connect()
    try {
      await dropWithRetry(cleanup, name)
    } finally {
      await cleanup.end()
    }
  }

  try {
    const { baselineSql, migrations } = await loadProductionMigrationPlan()
    await pool.query(baselineSql)
    await pool.query(`CREATE TABLE ${LEDGER} (
      migration_id text PRIMARY KEY,
      sha256 char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`)
    await pool.query(`INSERT INTO ${LEDGER}(migration_id, sha256) VALUES ($1, $2)`, [baseline.id, baseline.sha256])
    for (const migration of migrations) {
      await pool.query(migration.sql)
      await pool.query(`INSERT INTO ${LEDGER}(migration_id, sha256) VALUES ($1, $2)`, [migration.id, migration.sha256])
    }
  } catch (error) {
    await drop()
    throw error
  }
  return { url, pool, drop }
}

const SEED_ROLES = {
  owner: 'Researcher',
  manager: 'Deputy Director',
  reviewer: 'Researcher',
  member: 'Researcher',
  outsider: 'Researcher',
}

/** Creates one user per key; the manager supervises the owner. Passwords are generated test values. */
export async function seedUsers(pool) {
  const users = {}
  for (const [key, role] of Object.entries(SEED_ROLES)) {
    const password = `Tp-${randomBytes(9).toString('base64url')}-9a`
    const email = `${key}.${randomBytes(3).toString('hex')}@example.test`
    const hash = await bcrypt.hash(password, 4)
    const { rows } = await pool.query(
      `INSERT INTO users(name, email, password_hash, role, division, must_change_password)
       VALUES ($1, $2, $3, $4, 'Test Division', FALSE) RETURNING id`,
      [`Test ${key}`, email, hash, role],
    )
    users[key] = { id: rows[0].id, email, password, role }
  }
  await pool.query('UPDATE users SET supervisor_id=$1 WHERE id=$2', [users.manager.id, users.owner.id])
  return users
}

/** An assignment (owner, reviewer, member) with one Draft task owned by owner and reviewed by reviewer. */
export async function seedTask(pool, users) {
  const assignment = await pool.query(
    `INSERT INTO assignments(title, division, status, created_by)
     VALUES ('Test assignment', 'Test Division', 'In Progress', $1) RETURNING id`,
    [users.owner.id],
  )
  const assignmentId = assignment.rows[0].id
  const members = [
    [users.owner.id, 'Lead'],
    [users.reviewer.id, 'Reviewer'],
    [users.member.id, 'Contributor'],
  ]
  for (const [userId, memberRole] of members) {
    await pool.query(
      'INSERT INTO assignment_members(assignment_id, user_id, member_role) VALUES ($1, $2, $3)',
      [assignmentId, userId, memberRole],
    )
  }
  const task = await pool.query(
    `INSERT INTO assignment_tasks(assignment_id, title, owner_id, reviewer_id, created_by, contribution_status)
     VALUES ($1, 'Test task', $2, $3, $2, 'Draft') RETURNING id`,
    [assignmentId, users.owner.id, users.reviewer.id],
  )
  return { assignmentId, taskId: task.rows[0].id }
}
