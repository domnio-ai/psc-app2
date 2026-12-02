import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import fs from 'node:fs/promises'
import { createAuthRateLimiter, createAuthRateLimitMiddleware, authRateLimitPolicies } from '../src/auth-rate-limit.js'
import { installProtectedRawUploadHandling, protectedRawUploadPaths } from '../src/protected-upload-body.js'

function createMemoryStore() {
  const rows = new Map()
  let now = 0
  return {
    rows,
    advance(ms) { now += ms },
    async read(key, windowMs) {
      const row = rows.get(key)
      if (!row || now - row.startedAt >= windowMs) return null
      return { request_count: row.count, retry_after_seconds: Math.max(1, Math.ceil((row.startedAt + windowMs - now) / 1000)) }
    },
    async consume(key, windowMs, limit) {
      let row = rows.get(key)
      if (!row || now - row.startedAt >= windowMs) row = { startedAt: now, count: 0 }
      row.count = Math.min(row.count + 1, limit + 1)
      rows.set(key, row)
      return { request_count: row.count, retry_after_seconds: Math.max(1, Math.ceil((row.startedAt + windowMs - now) / 1000)) }
    },
    async clear(key) { rows.delete(key) },
  }
}

const unitPolicy = { windowMs: 1_000, ipLimit: 20, subjectLimit: 2 }

test('rate limit counters are keyed by HMAC and shared through the persistent store interface', async () => {
  const store = createMemoryStore()
  const firstInstance = createAuthRateLimiter({ store, secret: 'phase-two-a-test-secret-that-is-not-used-in-production' })
  const secondInstance = createAuthRateLimiter({ store, secret: 'phase-two-a-test-secret-that-is-not-used-in-production' })
  const input = { scope: 'login', ip: '192.0.2.20', subject: 'target@example.invalid', policy: unitPolicy }

  assert.equal((await firstInstance.consumeRequest(input)).allowed, true)
  assert.equal((await secondInstance.consumeRequest(input)).allowed, true)
  const limited = await firstInstance.consumeRequest(input)
  assert.equal(limited.allowed, false)
  assert.equal(limited.limitedBy, 'subject-ip')
  assert.ok([...store.rows.keys()].every(key => /^[a-f0-9]{64}$/.test(key)))
  assert.equal([...store.rows.keys()].some(key => key.includes('target@example.invalid') || key.includes('192.0.2.20')), false)
})

test('IP limits apply across subjects while an identity limit is isolated to its source IP', async () => {
  const store = createMemoryStore()
  const limiter = createAuthRateLimiter({ store, secret: 'phase-two-a-test-secret-that-is-not-used-in-production' })
  const policy = { windowMs: 1_000, ipLimit: 3, subjectLimit: 1 }

  assert.equal((await limiter.consumeRequest({ scope: 'forgotPassword', ip: '192.0.2.30', subject: 'a@example.invalid', policy })).allowed, true)
  assert.equal((await limiter.consumeRequest({ scope: 'forgotPassword', ip: '192.0.2.30', subject: 'a@example.invalid', policy })).allowed, false)
  assert.equal((await limiter.consumeRequest({ scope: 'forgotPassword', ip: '192.0.2.30', subject: 'b@example.invalid', policy })).allowed, true)
  assert.equal((await limiter.consumeRequest({ scope: 'forgotPassword', ip: '192.0.2.31', subject: 'a@example.invalid', policy })).allowed, true)
})

test('rate limits expire at the window boundary and successful reset can clear only its subject bucket', async () => {
  const store = createMemoryStore()
  const limiter = createAuthRateLimiter({ store, secret: 'phase-two-a-test-secret-that-is-not-used-in-production' })
  const input = { scope: 'resetPassword', ip: '192.0.2.40', subject: 'reset-token-value', policy: { ...unitPolicy, subjectLimit: 1 } }

  assert.equal((await limiter.consumeRequest(input)).allowed, true)
  assert.equal((await limiter.consumeRequest(input)).allowed, false)
  await limiter.clearSubject(input.scope, input.ip, input.subject)
  assert.equal((await limiter.consumeRequest(input)).allowed, true)
  store.advance(1_001)
  assert.equal((await limiter.consumeRequest(input)).allowed, true)
  assert.equal(authRateLimitPolicies.login.windowMs, 15 * 60 * 1_000)
})

test('rate-limit middleware returns generic 429 with Retry-After without echoing account identifiers', async () => {
  const store = createMemoryStore()
  const limiter = createAuthRateLimiter({ store, secret: 'phase-two-a-test-secret-that-is-not-used-in-production' })
  const policy = { windowMs: 60_000, ipLimit: 20, subjectLimit: 1 }
  const middleware = createAuthRateLimitMiddleware({ limiter, scope: 'forgotPassword', policy, subjectFrom: req => req.validated.email })
  const makeResponse = () => ({ headers: {}, set(name, value) { this.headers[name] = value; return this }, status(value) { this.statusCode = value; return this }, json(value) { this.body = value; return this } })
  const request = { ip: '192.0.2.50', validated: { email: 'private@example.invalid' }, socket: { remoteAddress: '127.0.0.1' } }
  let nextCalls = 0
  await middleware(request, makeResponse(), () => { nextCalls += 1 })
  const limitedResponse = makeResponse()
  await middleware(request, limitedResponse, () => { nextCalls += 1 })

  assert.equal(nextCalls, 1)
  assert.equal(limitedResponse.statusCode, 429)
  assert.match(limitedResponse.headers['Retry-After'], /^\d+$/)
  assert.equal(limitedResponse.body.error.includes('private@example.invalid'), false)
  assert.equal(limitedResponse.headers['Cache-Control'], 'no-store')
})

test('protected raw upload middleware authenticates before parsing and leaves public auth routes open', async t => {
  const app = express()
  const events = []
  const rawParser = express.raw({ type: 'application/octet-stream', limit: '8b' })
  const authenticate = (req, res, next) => {
    events.push(`${req.get('x-case')}:auth`)
    if (!req.get('authorization')) return res.status(401).json({ error: 'Authentication required.' })
    req.user = { id: 'test-user' }
    return next()
  }
  const parser = (req, res, next) => {
    events.push(`${req.get('x-case')}:parser`)
    return rawParser(req, res, next)
  }

  installProtectedRawUploadHandling(app, { authenticate, parser })
  app.get('/api/health', (_req, res) => res.json({ status: 'healthy' }))
  app.post('/api/auth/login', express.json(), (_req, res) => res.json({ accepted: true }))
  app.post('/api/auth/forgot-password', express.json(), (_req, res) => res.json({ message: 'If the account exists, instructions will be sent.' }))
  app.post('/api/auth/reset-password', express.json(), (_req, res) => res.status(400).json({ error: 'This reset link is invalid or expired.' }))
  app.post('/api/documents/:id/import', (req, res) => {
    events.push(`${req.get('x-case')}:handler`)
    res.json({ authenticated: Boolean(req.user), bytes: req.body.length })
  })
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: 'Request body rejected.' }))

  const server = app.listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
  const base = `http://127.0.0.1:${server.address().port}`
  const upload = (caseName, { authorization, body, encoding } = {}) => fetch(`${base}/api/documents/test/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Case': caseName,
      ...(authorization ? { Authorization: authorization } : {}),
      ...(encoding ? { 'Content-Encoding': encoding } : {}),
    },
    body,
  })
  const requestHeaders = (caseName, headers = {}) => ({ ...headers, 'X-Case': caseName })

  await t.test('unauthenticated malformed upload is rejected before parser invocation', async () => {
    events.length = 0
    const response = await upload('unauth-malformed', { body: Buffer.from('not-gzip'), encoding: 'gzip' })
    assert.equal(response.status, 401)
    assert.deepEqual(events, ['unauth-malformed:auth'])
  })

  await t.test('unauthenticated oversized upload is rejected before the size parser runs', async () => {
    events.length = 0
    const response = await upload('unauth-oversized', { body: Buffer.from('123456789') })
    assert.equal(response.status, 401)
    assert.deepEqual(events, ['unauth-oversized:auth'])
  })

  await t.test('authenticated upload is parsed and reaches its handler', async () => {
    events.length = 0
    const response = await upload('valid', { authorization: 'Bearer integration-test', body: Buffer.from('valid') })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { authenticated: true, bytes: 5 })
    assert.deepEqual(events, ['valid:auth', 'valid:parser', 'valid:handler'])
  })

  await t.test('authenticated oversized upload receives 413 after authentication', async () => {
    events.length = 0
    const response = await upload('oversized', { authorization: 'Bearer integration-test', body: Buffer.from('123456789') })
    assert.equal(response.status, 413)
    assert.deepEqual(events, ['oversized:auth', 'oversized:parser'])
  })

  await t.test('authenticated malformed compressed upload is rejected by parser after authentication', async () => {
    events.length = 0
    const response = await upload('malformed-authenticated', { authorization: 'Bearer integration-test', body: Buffer.from('not-gzip'), encoding: 'gzip' })
    assert.equal(response.status, 400)
    assert.deepEqual(events, ['malformed-authenticated:auth', 'malformed-authenticated:parser'])
  })

  await t.test('health and login remain public to bearer authentication', async () => {
    assert.equal((await fetch(`${base}/api/health`)).status, 200)
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: requestHeaders('public-login', { 'Content-Type': 'application/json' }), body: JSON.stringify({ email: 'test@example.invalid' }),
    })
    assert.equal(response.status, 200)
    assert.equal((await fetch(`${base}/api/auth/forgot-password`, {
      method: 'POST', headers: requestHeaders('public-forgot', { 'Content-Type': 'application/json' }), body: JSON.stringify({ email: 'test@example.invalid' }),
    })).status, 200)
    assert.equal((await fetch(`${base}/api/auth/reset-password`, {
      method: 'POST', headers: requestHeaders('public-reset', { 'Content-Type': 'application/json' }), body: JSON.stringify({ token: 'a'.repeat(64), newPassword: 'Strong-password-1!' }),
    })).status, 400)
  })
})

test('the live app installs early raw-upload authentication before body parsers and auth routes', async () => {
  const source = await fs.readFile(new URL('../src/app.js', import.meta.url), 'utf8')
  const uploadHandling = await fs.readFile(new URL('../src/protected-upload-body.js', import.meta.url), 'utf8')
  assert.match(source, /installProtectedRawUploadHandling\(app,[\s\S]*?authenticate,[\s\S]*?express\.raw/)
  assert.match(source, /app\.set\('trust proxy',config\.trustProxyHops\)/)
  assert.match(source, /app\.post\('\/api\/auth\/change-password',authenticate,[\s\S]*?limitChangePassword/)
  assert.match(uploadHandling, /for \(const routePath of protectedRawUploadPaths\) app\.use\(routePath, authenticate\)[\s\S]*for \(const routePath of protectedRawUploadPaths\) app\.use\(routePath, parserByPath\[routePath\] \|\| parser\)/)
  assert.equal(protectedRawUploadPaths.length, 10)
})

test('forgot-password response no longer exposes development reset tokens', async () => {
  const source = await fs.readFile(new URL('../src/app.js', import.meta.url), 'utf8')
  assert.match(source, /app\.post\('\/api\/auth\/forgot-password',validate\([\s\S]*?\),limitForgotPassword,[\s\S]*If an active account matches that email address, password reset instructions will be sent/)
  assert.doesNotMatch(source, /if\(config\.environment!=='production'&&resetToken\)response\.resetToken/)
  const linkService = await fs.readFile(new URL('../src/password-link-service.js', import.meta.url), 'utf8')
  assert.match(linkService, /resetUrl\.hash = new URLSearchParams\(\{ resetToken: rawToken \}\)\.toString\(\)/)
  const frontend = await fs.readFile(new URL('../../src/App.tsx', import.meta.url), 'utf8')
  assert.match(frontend, /new URLSearchParams\(fragment\)\.get\("resetToken"\)/)
})

test('numeric trusted-proxy hop count ignores spoofed addresses before the nearest proxy', async t => {
  const app = express()
  app.set('trust proxy', 1)
  app.get('/client-ip', (req, res) => res.json({ ip: req.ip }))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
  const response = await fetch(`http://127.0.0.1:${server.address().port}/client-ip`, {
    headers: { 'X-Forwarded-For': '198.51.100.222, 203.0.113.44' },
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).ip, '203.0.113.44', 'with one trusted proxy, the client address appended by that proxy is selected rather than the spoofed leftmost value')
})
