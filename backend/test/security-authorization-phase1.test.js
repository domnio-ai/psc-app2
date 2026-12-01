import test from 'node:test'
import assert from 'node:assert/strict'

process.env.DATABASE_URL = 'postgresql://app2_test:app2_test@127.0.0.1:0/app2_authz_isolated'
process.env.JWT_SECRET = 'phase-one-authorization-test-secret-not-for-production-001'

const { authorize } = await import('../src/auth.js')
const { db } = await import('../src/db.js')
const targetId = '11111111-1111-4111-8111-111111111111'

async function invokeGuard(role, method, path, body = {}, params = {}) {
  const response = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(value) { this.body = value; return this },
  }
  let nextCalls = 0
  let nextError = null
  const req = { user: { id: targetId, role }, method, path, body, params }
  await authorize('System Admin')(req, response, error => { nextCalls += 1; nextError = error || null })
  return { response, nextCalls, nextError }
}

test.after(async () => db.end())

test('Deputy Director cannot create a Director account', async () => {
  const result = await invokeGuard('Deputy Director', 'POST', '/api/users', { role: 'Director' })
  assert.equal(result.response.statusCode, 403)
  assert.equal(result.nextCalls, 0)
})

test('Assistant Director cannot create a Director account', async () => {
  const result = await invokeGuard('Assistant Director', 'POST', '/api/users', { role: 'Director' })
  assert.equal(result.response.statusCode, 403)
  assert.equal(result.nextCalls, 0)
})

test('Deputy Director cannot promote a user to Director', async () => {
  const result = await invokeGuard('Deputy Director', 'PATCH', `/api/users/${targetId}/role`, { role: 'Director' }, { id: targetId })
  assert.equal(result.response.statusCode, 403)
  assert.equal(result.nextCalls, 0)
})

test('Assistant Director cannot promote a user to Director', async () => {
  const result = await invokeGuard('Assistant Director', 'PATCH', `/api/users/${targetId}/role`, { role: 'Director' }, { id: targetId })
  assert.equal(result.response.statusCode, 403)
  assert.equal(result.nextCalls, 0)
})

test('a non-System Admin cannot grant System Admin through account creation or role change', async () => {
  const create = await invokeGuard('Deputy Director', 'POST', '/api/users', { role: 'System Admin' })
  const promote = await invokeGuard('Assistant Director', 'PATCH', `/api/users/${targetId}/role`, { role: 'System Admin' }, { id: targetId })
  assert.equal(create.response.statusCode, 403)
  assert.equal(create.nextCalls, 0)
  assert.equal(promote.response.statusCode, 403)
  assert.equal(promote.nextCalls, 0)
})

test('System Admin can reach permitted account creation and role administration', async () => {
  const create = await invokeGuard('System Admin', 'POST', '/api/users', { role: 'Director' })
  const promote = await invokeGuard('System Admin', 'PATCH', `/api/users/${targetId}/role`, { role: 'Director' }, { id: targetId })
  assert.equal(create.nextCalls, 1)
  assert.equal(create.nextError, null)
  assert.equal(promote.nextCalls, 1)
  assert.equal(promote.nextError, null)
})

test('Deputy and Assistant Directors retain access to existing scoped profile and reset checks', async () => {
  for (const role of ['Deputy Director', 'Assistant Director']) {
    const profile = await authorize('System Admin', 'Director', 'Deputy Director', 'Assistant Director')(
      { user: { id: targetId, role }, method: 'PATCH', path: `/api/users/${targetId}`, params: { id: targetId } },
      { status() { return this }, json() { return this } },
      error => assert.ifError(error),
    )
    const reset = await authorize('System Admin', 'Director', 'Deputy Director', 'Assistant Director')(
      { user: { id: targetId, role }, method: 'POST', path: `/api/users/${targetId}/reset-password`, params: { id: targetId } },
      { status() { return this }, json() { return this } },
      error => assert.ifError(error),
    )
    assert.equal(profile, undefined)
    assert.equal(reset, undefined)
  }
})
