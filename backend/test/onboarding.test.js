import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

// New members: first sign-in welcome, then the dashboard's "Getting started" list.
test('a new member is welcomed and works through the Getting started list', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  let appPool
  let server
  try {
    const { default: app } = await import('../src/app.js')
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
    const base = `http://127.0.0.1:${server.address().port}`
    const tokenFor = async (user) => createToken((await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [user.id])).rows[0])
    const call = async (user, method, url) => {
      const response = await fetch(`${base}${url}`, { method, headers: { Authorization: `Bearer ${await tokenFor(user)}` } })
      return { status: response.status, body: await response.json() }
    }

    const users = await seedUsers(db.pool)
    await seedTask(db.pool, users)
    const member = users.owner // supervised by the manager

    const first = await call(member, 'GET', '/api/onboarding')
    assert.equal(first.status, 200)
    assert.equal(first.body.showWelcome, true)
    assert.equal(first.body.checklist.visible, true)
    assert.equal(first.body.checklist.daysLeft, 14)
    assert.deepEqual(first.body.checklist.steps.map((step) => [step.key, step.done]),
      [['welcome', false], ['open-tasks', false], ['write-report', false], ['browse-repository', false], ['notifications', false]])

    const welcome = await call(member, 'GET', '/api/onboarding/welcome')
    assert.ok(welcome.body.people.some((person) => person.id === users.manager.id && person.relation === 'Your supervisor'))
    assert.equal(welcome.body.tasks.length, 1)
    assert.equal(welcome.body.assignments.length, 1)

    assert.equal((await call(member, 'POST', '/api/onboarding/welcomed')).status, 200)
    assert.equal((await call(member, 'POST', '/api/onboarding/steps/open-tasks')).status, 200)
    assert.equal((await call(member, 'POST', '/api/onboarding/steps/write-report')).status, 400, 'writing is read from the edit log, not claimed')
    assert.equal((await call(member, 'POST', '/api/onboarding/steps/anything')).status, 400)

    const after = await call(member, 'GET', '/api/onboarding')
    assert.equal(after.body.showWelcome, false)
    assert.deepEqual(after.body.checklist.steps.filter((step) => step.done).map((step) => step.key), ['welcome', 'open-tasks'])

    // Writing in a live report ticks "Write in a report".
    const document = (await db.pool.query(`INSERT INTO documents(kind, entity_type, entity_id, title, owner_id, created_by)
      VALUES ('task_report', 'assignment_task', gen_random_uuid(), 'Report', $1, $1) RETURNING id`, [member.id])).rows[0]
    await db.pool.query('INSERT INTO document_edit_log(document_id, user_id, session_started_at, first_edit_at, last_edit_at, edit_count) VALUES ($1, $2, NOW(), NOW(), NOW(), 1)', [document.id, member.id])
    assert.ok((await call(member, 'GET', '/api/onboarding')).body.checklist.steps.find((step) => step.key === 'write-report').done)

    // Hiding the list, then "Show the welcome again".
    await call(member, 'POST', '/api/onboarding/dismiss')
    assert.equal((await call(member, 'GET', '/api/onboarding')).body.checklist.visible, false)
    await call(member, 'POST', '/api/onboarding/replay')
    const replayed = (await call(member, 'GET', '/api/onboarding')).body
    assert.equal(replayed.showWelcome, true)
    assert.equal(replayed.checklist.visible, true)

    // Two weeks on, the list goes away by itself.
    await db.pool.query("UPDATE users SET onboarding_started_at=NOW()-INTERVAL '15 days' WHERE id=$1", [member.id])
    assert.equal((await call(member, 'GET', '/api/onboarding')).body.checklist.visible, false)
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
