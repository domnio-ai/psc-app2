import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedUsers } from './support/live-db.js'

// Feedback inbox: New -> Assigned -> Responded -> Closed, with notes, history and who may act.
test('public feedback is assigned, answered and closed in the Feedback inbox', async (t) => {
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
    const call = async (user, method, url, body) => {
      const headers = { 'Content-Type': 'application/json' }
      if (user) headers.Authorization = `Bearer ${await tokenFor(user)}`
      const response = await fetch(`${base}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
      const text = await response.text()
      return { status: response.status, body: text ? JSON.parse(text) : null }
    }

    const users = await seedUsers(db.pool)
    const manager = users.manager // Deputy Director
    const officer = users.owner
    const other = users.outsider

    const sent = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Feedback', title: 'Comments on the values report', description: 'The county tables in chapter three are hard to read.',
      organisation: 'County Public Service Board', name: 'A Reader', email: 'reader@example.test', phone: '', consent: true, website: '', elapsedMs: 9000,
    })
    assert.equal(sent.status, 201, JSON.stringify(sent.body))
    const id = (await db.pool.query("SELECT id FROM public_research_submissions WHERE kind='Feedback'")).rows[0].id
    const told = (await db.pool.query("SELECT entity_type,target_tab FROM notifications WHERE user_id=$1 AND entity_id=$2", [manager.id, id])).rows[0]
    assert.deepEqual(told, { entity_type: 'public_feedback', target_tab: 'Feedback' })

    // Managers see it; an officer it is not assigned to sees nothing and cannot open it.
    const managerList = await call(manager, 'GET', '/api/public-feedback')
    assert.equal(managerList.body.canManage, true)
    assert.equal(managerList.body.rows.length, 1)
    assert.equal(managerList.body.rows[0].status, 'New')
    assert.equal((await call(officer, 'GET', '/api/public-feedback')).body.rows.length, 0)
    assert.equal((await call(officer, 'GET', `/api/public-feedback/${id}`)).status, 403)
    assert.equal((await call(officer, 'POST', `/api/public-feedback/${id}/assign`, { userId: officer.id })).status, 403)

    // Assign: the officer is told and now sees and handles it.
    const assigned = await call(manager, 'POST', `/api/public-feedback/${id}/assign`, { userId: officer.id, note: 'Please reply this week.' })
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body))
    assert.equal(assigned.body.status, 'Assigned')
    assert.equal((await db.pool.query("SELECT COUNT(*)::int n FROM notifications WHERE user_id=$1 AND entity_id=$2 AND entity_type='public_feedback'", [officer.id, id])).rows[0].n, 1)
    assert.equal((await call(officer, 'GET', '/api/public-feedback')).body.rows.length, 1)
    assert.equal((await call(other, 'POST', `/api/public-feedback/${id}/note`, { body: 'Not mine' })).status, 403)

    assert.equal((await call(officer, 'POST', `/api/public-feedback/${id}/note`, { body: 'Checked chapter three.' })).status, 200)
    const shortReply = await call(officer, 'POST', `/api/public-feedback/${id}/respond`, { reply: 'Thanks' })
    assert.equal(shortReply.status, 400)

    // Recorded without emailing (a test never sends mail): the reply is kept for a manual reply.
    const replied = await call(officer, 'POST', `/api/public-feedback/${id}/respond`, { reply: 'Thank you. We will add clearer county tables in the next edition.', sendEmail: false })
    assert.equal(replied.status, 200, JSON.stringify(replied.body))
    assert.equal(replied.body.delivery, 'Manual')
    assert.equal(replied.body.warning, '')

    const closedItem = await call(officer, 'POST', `/api/public-feedback/${id}/close`, { note: 'Answered.' })
    assert.equal(closedItem.status, 200)
    assert.equal((await call(officer, 'POST', `/api/public-feedback/${id}/note`, { body: 'Late note' })).status, 200, 'notes stay possible for the record')
    assert.equal((await call(officer, 'POST', `/api/public-feedback/${id}/reopen`)).status, 403, 'only managers reopen')

    const detail = await call(manager, 'GET', `/api/public-feedback/${id}`)
    assert.equal(detail.body.status, 'Closed')
    assert.equal(detail.body.reply_delivery, 'Manual')
    assert.deepEqual(detail.body.events.map((event) => event.action), ['Assigned', 'Note', 'Responded', 'Closed', 'Note'])

    const reopened = await call(manager, 'POST', `/api/public-feedback/${id}/reopen`)
    assert.equal(reopened.body.status, 'Responded')

    // Staff who hold "Handles public feedback" run the inbox, and new feedback is shared among them:
    // it goes to the holder with the fewest open items, and only they are told.
    await db.pool.query('UPDATE users SET handles_public_feedback=TRUE WHERE id=ANY($1::uuid[])', [[officer.id, other.id]])
    assert.equal((await call(other, 'GET', '/api/public-feedback')).body.canManage, true, 'a holder runs the inbox')
    const second = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Feedback', title: 'Thank you for the internship report', description: 'The internship evaluation helped our county plan its own programme.',
      organisation: 'County Government', name: 'B Reader', email: 'reader2@example.test', phone: '', consent: true, website: '', elapsedMs: 9000,
    })
    assert.equal(second.status, 201, JSON.stringify(second.body))
    const secondRow = (await db.pool.query("SELECT id,status,assigned_to FROM public_research_submissions WHERE title='Thank you for the internship report'")).rows[0]
    assert.equal(secondRow.status, 'Assigned')
    // The officer already has open feedback (reopened above); the other holder has none.
    assert.equal(secondRow.assigned_to, other.id)
    const toldAbout = (await db.pool.query('SELECT user_id FROM notifications WHERE entity_id=$1', [secondRow.id])).rows.map((row) => row.user_id)
    assert.deepEqual(toldAbout, [other.id])
    assert.equal((await call(other, 'GET', `/api/public-feedback/${secondRow.id}`)).body.events[0].action, 'Assigned')
    await db.pool.query('UPDATE users SET handles_public_feedback=FALSE')

    // Anonymous feedback: kept without name, email or phone, and it cannot be replied to.
    const anonymousRequest = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Request', anonymous: true, title: 'An anonymous request', description: 'Please study something without knowing who asked.', website: '', elapsedMs: 9000,
    })
    assert.equal(anonymousRequest.status, 400, 'requests need contact details')
    const anonymousFeedback = await call(null, 'POST', '/api/public/research-submissions', {
      kind: 'Feedback', anonymous: true, title: 'The tables are hard to read', description: 'Several tables in the last report were too small to read on a phone.', website: '', elapsedMs: 9000,
    })
    assert.equal(anonymousFeedback.status, 201, JSON.stringify(anonymousFeedback.body))
    const anonymousRow = (await db.pool.query("SELECT id,submitter_name,email,phone,consent,anonymous FROM public_research_submissions WHERE title='The tables are hard to read'")).rows[0]
    assert.deepEqual({ name: anonymousRow.submitter_name, email: anonymousRow.email, phone: anonymousRow.phone, consent: anonymousRow.consent, anonymous: anonymousRow.anonymous },
      { name: 'Anonymous', email: '', phone: '', consent: false, anonymous: true })
    const noReply = await call(manager, 'POST', `/api/public-feedback/${anonymousRow.id}/respond`, { reply: 'Thank you for telling us about the tables.', sendEmail: false })
    assert.equal(noReply.status, 409)
    assert.equal((await call(manager, 'POST', `/api/public-feedback/${anonymousRow.id}/close`, { note: 'Passed to the editors.' })).status, 200)

    // Requests and proposals stay out of the Feedback inbox.
    await db.pool.query(`INSERT INTO public_research_submissions(reference,kind,title,description,organisation,submitter_name,email,consent)
      VALUES('PRQ-TEST-0002','Request','A request','Please study staff mobility between counties.','Ministry','Someone','someone@example.test',TRUE)`)
    assert.equal((await call(manager, 'GET', '/api/public-feedback')).body.rows.length, 3)
  } finally {
    server?.close()
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
