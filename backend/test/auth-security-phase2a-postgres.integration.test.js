import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'

const databaseUrl = process.env.APP2_INTEGRATION_DATABASE_URL

if (!databaseUrl) {
  test('PostgreSQL Phase 2A authentication integration coverage', { skip: 'Set APP2_INTEGRATION_DATABASE_URL to an isolated disposable PostgreSQL test database.' }, () => {})
} else {
  const parsed = new URL(databaseUrl)
  if (parsed.hostname !== '127.0.0.1'
    || !/^\/app2_phase1_it_[a-f0-9]{16}$/.test(parsed.pathname)
    || !/^app2_phase1_it_[a-f0-9]{8}$/.test(decodeURIComponent(parsed.username))
    || process.env.DATABASE_URL !== databaseUrl) {
    throw new Error('Phase 2A integration tests require the dedicated loopback-only disposable database.')
  }

  process.env.NODE_ENV = 'production'
  process.env.TRUST_PROXY_HOPS = '0'
  process.env.JWT_SECRET = 'phase-two-a-integration-only-secret-never-for-production-001'
  process.env.FRONTEND_ORIGIN = 'https://integration.invalid'
  process.env.SMTP_ENABLED = 'false'
  process.env.SMTP_HOST = ''
  process.env.SMTP_USER = ''
  process.env.SMTP_PASSWORD = ''
  process.env.SMTP_FROM = ''

  const [{ default: app }, { db }, bcryptModule] = await Promise.all([
    import('../src/app.js'),
    import('../src/db.js'),
    import('bcryptjs'),
  ])
  const bcrypt = bcryptModule.default || bcryptModule

  test('real PostgreSQL shares authentication limits and keeps recovery responses generic', async t => {
    const tag = parsed.pathname.slice('/app2_phase1_it_'.length)
    const password = `Disposable-${tag}-Pass9!`
    const email = `phase2a-${tag}@example.invalid`
    const alternateEmail = `phase2a-other-${tag}@example.invalid`
    const userIds = []
    let server
    let baseUrl

    const createUser = async (address, name) => {
      const passwordHash = await bcrypt.hash(password, 4)
      const row = (await db.query(`INSERT INTO users(name,email,password_hash,role,division,active,token_version,must_change_password)
        VALUES($1,$2,$3,'Researcher','Integration',TRUE,0,FALSE) RETURNING id,email`, [name, address, passwordHash])).rows[0]
      userIds.push(row.id)
      return row
    }
    const post = async (path, body, extraHeaders = {}, bearerToken = null) => {
      const response = await fetch(`${baseUrl}/api/auth/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}), ...extraHeaders }, body: JSON.stringify(body),
      })
      return { response, body: await response.json() }
    }

    try {
      await db.query('SELECT 1')
      const account = await createUser(email, `Phase 2A User ${tag}`)
      await createUser(alternateEmail, `Phase 2A Alternate ${tag}`)
      server = app.listen(0, '127.0.0.1')
      await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
      baseUrl = `http://127.0.0.1:${server.address().port}`

      await t.test('the real API rejects an unauthenticated malformed raw upload before parsing it', async () => {
        const response = await fetch(`${baseUrl}/api/documents/00000000-0000-4000-8000-000000000001/supersede`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip' },
          body: Buffer.from('not-a-gzip-stream'),
        })
        assert.equal(response.status, 401, 'if the raw parser ran first this malformed compressed body would be rejected with 400')
      })

      await t.test('login limits are enforced by source IP and IP/account pair, then expire', async () => {
        const knownFailure = await post('login', { email, password: 'Incorrect disposable password' })
        const unknownFailure = await post('login', { email: `unknown-${tag}@example.invalid`, password: 'Incorrect disposable password' })
        assert.equal(knownFailure.response.status, 401)
        assert.equal(unknownFailure.response.status, 401)
        assert.deepEqual(knownFailure.body, unknownFailure.body, 'login must not reveal whether the email exists')
        for (let attempt = 1; attempt <= 9; attempt += 1) {
          const result = await post('login', { email, password: 'Incorrect disposable password' })
          assert.equal(result.response.status, 401, `failed-login attempt ${attempt} should remain a generic credential failure`)
          assert.equal(result.body.error.includes(email), false)
        }
        const blocked = await post('login', { email, password: 'Incorrect disposable password' })
        assert.equal(blocked.response.status, 429)
        assert.match(blocked.response.headers.get('retry-after') || '', /^\d+$/)
        assert.doesNotMatch(JSON.stringify(blocked.body), new RegExp(tag))
        const spoofed = await post('login', { email, password: 'Incorrect disposable password' }, { 'X-Forwarded-For': '198.51.100.250' })
        assert.equal(spoofed.response.status, 429, 'direct API mode must ignore client-supplied forwarded IP headers')

        const otherAccount = await post('login', { email: alternateEmail, password: 'Incorrect disposable password' })
        assert.equal(otherAccount.response.status, 401, 'one IP/account pair limit must not lock another account')
        await db.query("UPDATE auth_rate_limit_buckets SET window_started_at=clock_timestamp()-INTERVAL '16 minutes'")
        const afterWindow = await post('login', { email, password: 'Incorrect disposable password' })
        assert.equal(afterWindow.response.status, 401, 'login access should recover after the fixed window expires')
        assert.ok(account.id)
      })

      await t.test('current-password verification has a separate authenticated account limit', async () => {
        const login = await post('login', { email, password })
        assert.equal(login.response.status, 200)
        for (let attempt = 1; attempt <= 10; attempt += 1) {
          const result = await post('change-password', { currentPassword: 'wrong-current-password', newPassword: 'Changed-Strong-Pass9!' }, {}, login.body.token)
          assert.equal(result.response.status, 400)
        }
        const blocked = await post('change-password', { currentPassword: 'wrong-current-password', newPassword: 'Changed-Strong-Pass9!' }, {}, login.body.token)
        assert.equal(blocked.response.status, 429)
        assert.match(blocked.response.headers.get('retry-after') || '', /^\d+$/)
        await db.query("UPDATE auth_rate_limit_buckets SET window_started_at=clock_timestamp()-INTERVAL '16 minutes'")
        const afterWindow = await post('change-password', { currentPassword: 'wrong-current-password', newPassword: 'Changed-Strong-Pass9!' }, {}, login.body.token)
        assert.equal(afterWindow.response.status, 400)
      })

      await t.test('known and unknown email recovery responses are indistinguishable and attempts are limited', async () => {
        const known = await post('forgot-password', { email })
        const unknown = await post('forgot-password', { email: `missing-${tag}@example.invalid` })
        assert.equal(known.response.status, 200)
        assert.equal(unknown.response.status, 200)
        assert.deepEqual(known.body, unknown.body)
        assert.equal(Object.hasOwn(known.body, 'resetToken'), false)
        assert.equal(Object.hasOwn(unknown.body, 'resetToken'), false)

        const throttledAddress = `throttled-${tag}@example.invalid`
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const response = await post('forgot-password', { email: throttledAddress })
          assert.equal(response.response.status, 200)
          assert.deepEqual(response.body, known.body)
        }
        const throttled = await post('forgot-password', { email: throttledAddress })
        assert.equal(throttled.response.status, 429)
        assert.match(throttled.response.headers.get('retry-after') || '', /^\d+$/)
        assert.doesNotMatch(JSON.stringify(throttled.body), new RegExp(throttledAddress))
        await db.query("UPDATE auth_rate_limit_buckets SET window_started_at=clock_timestamp()-INTERVAL '2 hours'")
        assert.equal((await post('forgot-password', { email: throttledAddress })).response.status, 200)

        const accountReset = await db.query('SELECT COUNT(*)::int AS count FROM password_reset_tokens WHERE user_id=$1 AND used_at IS NULL', [account.id])
        assert.equal(accountReset.rows[0].count, 0, 'when SMTP is disabled, no unusable reset token should be created or invalidate an existing link')
      })

      await t.test('reset-token guessing is throttled, expiry restores attempts, and valid reset consumes its token', async () => {
        const invalidToken = randomBytes(32).toString('hex')
        for (let attempt = 1; attempt <= 8; attempt += 1) {
          assert.equal((await post('reset-password', { token: invalidToken, newPassword: 'New-Strong-Pass9!' })).response.status, 400)
        }
        const blocked = await post('reset-password', { token: invalidToken, newPassword: 'New-Strong-Pass9!' })
        assert.equal(blocked.response.status, 429)
        assert.match(blocked.response.headers.get('retry-after') || '', /^\d+$/)
        await db.query("UPDATE auth_rate_limit_buckets SET window_started_at=clock_timestamp()-INTERVAL '16 minutes'")
        assert.equal((await post('reset-password', { token: invalidToken, newPassword: 'New-Strong-Pass9!' })).response.status, 400)

        const resetToken = randomBytes(32).toString('hex')
        const tokenHash = createHash('sha256').update(resetToken).digest('hex')
        await db.query("INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')", [account.id, tokenHash])
        const completed = await post('reset-password', { token: resetToken, newPassword: 'New-Strong-Pass9!' })
        assert.equal(completed.response.status, 200)
        const reused = await post('reset-password', { token: resetToken, newPassword: 'Another-Strong-Pass9!' })
        assert.equal(reused.response.status, 400, 'a reset token remains single-use')

        const keys = (await db.query('SELECT bucket_key FROM auth_rate_limit_buckets')).rows.map(row => row.bucket_key)
        assert.ok(keys.every(key => /^[a-f0-9]{64}$/.test(key)), 'database stores HMAC digests, not raw email addresses, IPs or reset tokens')
      })
    } finally {
      if (server) await new Promise(resolve => server.close(resolve))
      if (userIds.length) {
        await db.query('DELETE FROM password_reset_tokens WHERE user_id=ANY($1::uuid[])', [userIds]).catch(() => {})
        await db.query("DELETE FROM audit_logs WHERE user_id=ANY($1::uuid[]) OR entity_id=ANY($2::text[])", [userIds, userIds]).catch(() => {})
        await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]).catch(() => {})
      }
      await db.query('DELETE FROM auth_rate_limit_buckets').catch(() => {})
      await db.end()
    }
  })
}
