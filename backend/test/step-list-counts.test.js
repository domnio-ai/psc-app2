import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'

// Step workspaces (spec 2026-12-11, 5.4): list rows carry the counts the step rules need.
test('list responses carry step counts', async (t) => {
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
    const get = async (user, url) => {
      const response = await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${await tokenFor(user)}` } })
      const body = await response.text()
      assert.equal(response.status, 200, `${url}: ${body}`)
      return JSON.parse(body)
    }

    const users = await seedUsers(db.pool)
    const { assignmentId, taskId } = await seedTask(db.pool, users)
    // A second task with no reviewer; the seeded task approved (Integrated) but not finalised.
    const second = (await db.pool.query(
      `INSERT INTO assignment_tasks(assignment_id, title, owner_id, created_by, contribution_status, due_date)
       VALUES ($1, 'No reviewer yet', $2, $2, 'Draft', CURRENT_DATE - 3) RETURNING id`,
      [assignmentId, users.owner.id],
    )).rows[0].id
    await db.pool.query(`UPDATE assignment_tasks SET contribution_status='Integrated' WHERE id=$1`, [taskId])
    await db.pool.query(
      `INSERT INTO documents(kind, entity_type, entity_id, title, owner_id, created_by) VALUES ('task_report', 'assignment_task', $1, 'Report', $2, $2)`,
      [second, users.owner.id],
    )

    const assignment = (await get(users.owner, '/api/assignments')).find((row) => row.id === assignmentId)
    assert.equal(assignment.tasks_without_owner_count, 0)
    assert.equal(assignment.tasks_without_reviewer_count, 1)
    assert.equal(assignment.task_reports_approved_count, 1)
    assert.equal(assignment.task_reports_unfinalised_count, 1)
    assert.equal(assignment.late_task_count, 1)
    assert.equal(assignment.final_report_started, false)
    assert.equal(assignment.final_report_reviewer_id, null)

    const tasks = await get(users.owner, '/api/tasks')
    assert.equal(tasks.find((row) => row.id === second).report_started, true)
    assert.equal(tasks.find((row) => row.id === taskId).report_started, false)
    const assignmentTasks = await get(users.owner, `/api/assignments/${assignmentId}/tasks`)
    assert.equal(assignmentTasks.find((row) => row.id === second).report_started, true)

    const projectId = (await db.pool.query(
      `INSERT INTO research_projects(title, research_question, objectives, lead_id, status) VALUES ('Readiness', 'Q', 'O', $1, 'Active') RETURNING id`,
      [users.owner.id],
    )).rows[0].id
    await db.pool.query(
      `INSERT INTO research_sources(project_id, source_type, title, created_by) VALUES ($1, 'Report', 'A source', $2)`,
      [projectId, users.owner.id],
    )
    await db.pool.query(
      `INSERT INTO research_report_versions(project_id, version_number, title, report_snapshot, status, submitted_by, created_by, snapshot_sha256)
       VALUES ($1, 1, 'Readiness', '{}'::jsonb, 'Submitted', $2, $2, repeat('0', 64))`,
      [projectId, users.owner.id],
    )
    const listed = (await get(users.owner, '/api/research?view=my')).find((row) => row.id === projectId)
    const detail = await get(users.owner, `/api/research/${projectId}`)
    for (const row of [listed, detail]) {
      assert.equal(row.evidence_count, 1)
      assert.equal(row.latest_report_status, 'Submitted')
      assert.equal(row.report_started, true)
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (appPool) await appPool.end()
    await db.drop()
  }
})
