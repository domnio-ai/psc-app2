import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'

// Manual password reset: a manager sets a one-time temporary password for someone in their scope.
test('a manager sets a temporary password that forces a change at next sign-in', async (t) => {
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
    const call = async (token, method, url, body) => {
      const headers = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = `Bearer ${token}`
      const response = await fetch(`${base}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
      const text = await response.text()
      return { status: response.status, body: text ? JSON.parse(text) : null }
    }

    const users = await seedUsers(db.pool)
    const managerToken = await tokenFor(users.manager) // Deputy Director; supervises the owner
    const ownerOldToken = await tokenFor(users.owner)

    assert.equal((await call(await tokenFor(users.outsider), 'POST', `/api/users/${users.owner.id}/temporary-password`)).status, 403, 'a researcher cannot')
    assert.equal((await call(managerToken, 'POST', `/api/users/${users.manager.id}/temporary-password`)).status, 409, 'not for your own account')

    const set = await call(managerToken, 'POST', `/api/users/${users.owner.id}/temporary-password`)
    assert.equal(set.status, 200, JSON.stringify(set.body))
    const temporary = set.body.temporaryPassword
    assert.match(temporary, /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/)

    // The old session ends; the old password no longer works; the temporary one does and forces a change.
    assert.equal((await call(ownerOldToken, 'GET', '/api/auth/me')).status, 401)
    assert.equal((await call(null, 'POST', '/api/auth/login', { email: users.owner.email, password: users.owner.password })).status, 401)
    const login = await call(null, 'POST', '/api/auth/login', { email: users.owner.email, password: temporary })
    assert.equal(login.status, 200, JSON.stringify(login.body))
    assert.equal(login.body.user.must_change_password, true)

    // The audit trail records who did it, never the password.
    const audit = (await db.pool.query("SELECT details::text details FROM audit_logs WHERE action='USER_TEMPORARY_PASSWORD_SET'")).rows
    assert.equal(audit.length, 1)
    assert.ok(!audit[0].details.includes(temporary))
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
