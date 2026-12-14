import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

// Integrity on creation: a task or assignment cannot be created without its required fields,
// whichever screen or script sends it (the wizards check the same fields first).
test('creating a task or assignment requires its brief, people and dates', async (t) => {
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
    const post = async (user, url, body) => {
      const response = await fetch(`${base}${url}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await tokenFor(user)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: response.status, text: await response.text() }
    }
    const day = (n) => {
      const date = new Date(Date.now() + n * 86400000)
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(date)
    }

    const users = await seedUsers(db.pool)
    const { assignmentId } = await seedTask(db.pool, users)

    // Task: no purpose, no description, no owner.
    const bareTask = await post(users.manager, `/api/assignments/${assignmentId}/tasks`, {
      title: 'Bare task', startDate: day(1), dueDate: day(5),
    })
    assert.equal(bareTask.status, 400, bareTask.text)
    assert.match(bareTask.text, /purpose|task is for/i)

    const shortBrief = await post(users.manager, `/api/assignments/${assignmentId}/tasks`, {
      title: 'Short brief', ownerId: users.owner.id, taskPurpose: 'Why', description: 'Do it', startDate: day(1), dueDate: day(5),
    })
    assert.equal(shortBrief.status, 400, shortBrief.text)

    const fullTask = await post(users.manager, `/api/assignments/${assignmentId}/tasks`, {
      title: 'Complete task', ownerId: users.owner.id,
      taskPurpose: 'Show which provisions are out of date.',
      description: 'Compare each chapter with current law and circulars.',
      startDate: day(1), dueDate: day(5),
    })
    assert.ok([200, 201].includes(fullTask.status), fullTask.text)

    // Assignment: no brief, objective, lead or dates.
    const bareAssignment = await post(users.manager, '/api/assignments', { title: 'Bare assignment', division: 'Test Division' })
    assert.equal(bareAssignment.status, 400, bareAssignment.text)
    for (const word of [/brief/i, /objective/i, /lead/i, /start date/i, /due date/i]) assert.match(bareAssignment.text, word)

    const fullAssignment = await post(users.manager, '/api/assignments', {
      title: 'Complete assignment', division: 'Test Division',
      description: 'Review the manual.', objective: 'Propose updated policy statements.',
      expectedOutput: 'Final Assignment Report', leadId: users.owner.id, memberIds: [users.owner.id],
      startDate: day(1), dueDate: day(30),
    })
    assert.ok([200, 201].includes(fullAssignment.status), fullAssignment.text)
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
