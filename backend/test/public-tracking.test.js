import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'

// The public tracks what they sent with "Talk to us": reference plus tracking code (or email).
test('a sender tracks their submission by reference and code or email, and sees only public detail', async (t) => {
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
    const call = async (user, method, url, body) => {
      const headers = { 'Content-Type': 'application/json' }
      if (user) headers.Authorization = `Bearer ${await createToken((await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [user.id])).rows[0])}`
      const response = await fetch(`${base}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
      const text = await response.text()
      return { status: response.status, body: text ? JSON.parse(text) : null }
    }
    const users = await seedUsers(db.pool)

    const sent = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Feedback', title: 'The county tables are hard to read', description: 'Several county tables were too small to read on a phone.',
      organisation: 'County Board', name: 'A Reader', email: 'Reader@Example.test', phone: '', consent: true, website: '', elapsedMs: 9000,
    })
    assert.equal(sent.status, 201, JSON.stringify(sent.body))
    const { reference, trackingCode } = sent.body
    assert.match(trackingCode, /^[A-Z2-9]{8}$/)
    assert.notEqual((await db.pool.query('SELECT tracking_code_hash FROM public_research_submissions WHERE reference=$1', [reference])).rows[0].tracking_code_hash, trackingCode, 'only the hash is kept')

    const byCode = await call(null, 'POST', '/api/public/research-submissions/track', { reference, code: trackingCode.toLowerCase() })
    assert.equal(byCode.status, 200, JSON.stringify(byCode.body))
    assert.equal(byCode.body.status, 'Received')
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference, email: 'reader@example.test' })).body.status, 'Received')
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference, code: 'WRONG123' })).status, 404)
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference: 'PRQ-2026-9999', code: trackingCode })).status, 404)

    // Staff steps show as public statuses; the reply is shown, internal notes and staff names are not.
    const id = (await db.pool.query('SELECT id FROM public_research_submissions WHERE reference=$1', [reference])).rows[0].id
    await call(users.manager, 'POST', `/api/public-feedback/${id}/assign`, { userId: users.owner.id, note: 'Internal: check chapter three.' })
    await call(users.owner, 'POST', `/api/public-feedback/${id}/note`, { body: 'Internal note for staff only.' })
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference, code: trackingCode })).body.status, 'Being handled')
    await call(users.owner, 'POST', `/api/public-feedback/${id}/respond`, { reply: 'Thank you. The next edition will have larger county tables.', sendEmail: false })
    const answered = await call(null, 'POST', '/api/public/research-submissions/track', { reference, code: trackingCode })
    assert.equal(answered.body.status, 'Answered')
    assert.equal(answered.body.reply, 'Thank you. The next edition will have larger county tables.')
    assert.deepEqual(answered.body.steps.map((step) => step.label), ['Received', 'Being handled', 'Answered'])
    const shown = JSON.stringify(answered.body)
    assert.ok(!/Internal/.test(shown), 'no internal notes')
    assert.ok(!shown.includes(users.owner.email), 'no staff details')

    // Anonymous feedback has no email: only its code finds it.
    const anon = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Feedback', anonymous: true, title: 'Please publish summaries', description: 'Short summaries of each report would help busy readers.', website: '', elapsedMs: 9000,
    })
    assert.equal(anon.status, 201)
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference: anon.body.reference, email: 'anyone@example.test' })).status, 404)
    assert.equal((await call(null, 'POST', '/api/public/research-submissions/track', { reference: anon.body.reference, code: anon.body.trackingCode })).status, 200)
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
