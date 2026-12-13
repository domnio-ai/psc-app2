import {z} from 'zod'
import {authenticate} from './auth.js'
import {query} from './db.js'

// New members: a welcome on first sign-in (their details, who they work with, their current work)
// and a "Getting started" checklist on the dashboard for their first two weeks.
// Accounts that existed before this feature are treated as already welcomed.

export const ONBOARDING_DAYS = 14
// Steps the app marks when the member does them; "write-report" is read from the report edit log.
export const ONBOARDING_STEPS = [
  {key: 'welcome', label: 'Read the welcome', hint: 'Your details, your team and your work.'},
  {key: 'open-tasks', label: 'Open your tasks', hint: 'See the work assigned to you.', destination: 'Tasks'},
  {key: 'write-report', label: 'Write in a report', hint: 'Open a task report and add your first words.', destination: 'Tasks'},
  {key: 'browse-repository', label: 'Browse the Document Repository', hint: 'Where published reports and records are kept.', destination: 'Document Repository'},
  {key: 'notifications', label: 'Check your notifications', hint: 'Assignments, reviews and replies arrive here.', destination: 'Notifications'},
]
const MARKABLE = ONBOARDING_STEPS.filter((step) => step.key !== 'write-report' && step.key !== 'welcome').map((step) => step.key)

const stateFor = async (userId) => {
  const user = (await query(`SELECT u.id,u.name,u.email,u.role,u.division,u.supervisor_id,u.onboarding_started_at,u.onboarding_welcomed_at,
      u.onboarding_checklist_dismissed_at,s.name supervisor_name,s.role supervisor_role
    FROM users u LEFT JOIN users s ON s.id=u.supervisor_id WHERE u.id=$1`, [userId])).rows[0]
  const marked = new Set((await query('SELECT step_key FROM user_onboarding_steps WHERE user_id=$1', [userId])).rows.map((row) => row.step_key))
  if (user.onboarding_welcomed_at) marked.add('welcome')
  const wrote = (await query('SELECT 1 FROM document_edit_log WHERE user_id=$1 LIMIT 1', [userId])).rowCount > 0
  if (wrote) marked.add('write-report')
  const steps = ONBOARDING_STEPS.map((step) => ({...step, done: marked.has(step.key)}))
  const started = user.onboarding_started_at ? new Date(user.onboarding_started_at) : new Date()
  const daysIn = Math.floor((Date.now() - started.getTime()) / 86400000)
  const allDone = steps.every((step) => step.done)
  return {
    user,
    showWelcome: !user.onboarding_welcomed_at,
    checklist: {
      visible: !user.onboarding_checklist_dismissed_at && daysIn < ONBOARDING_DAYS && !allDone,
      daysLeft: Math.max(0, ONBOARDING_DAYS - daysIn),
      steps,
    },
  }
}

export function registerOnboardingRoutes(app) {
  app.get('/api/onboarding', authenticate, async (req, res, next) => {
    try {
      // The first look starts the two weeks.
      await query('UPDATE users SET onboarding_started_at=NOW() WHERE id=$1 AND onboarding_started_at IS NULL', [req.user.id])
      const {user, showWelcome, checklist} = await stateFor(req.user.id)
      res.json({showWelcome, checklist, profile: {
        name: user.name, email: user.email, role: user.role, division: user.division,
        supervisorName: user.supervisor_name, supervisorRole: user.supervisor_role,
      }})
    } catch (error) { next(error) }
  })

  // The welcome's "who you work with" and "your work now".
  app.get('/api/onboarding/welcome', authenticate, async (req, res, next) => {
    try {
      const me = (await query('SELECT id,supervisor_id FROM users WHERE id=$1', [req.user.id])).rows[0]
      const people = (await query(`SELECT id,name,role,division,
          CASE WHEN id=$2 THEN 'Your supervisor' WHEN supervisor_id=$1 THEN 'Reports to you' ELSE 'Same team' END relation
        FROM users WHERE active=TRUE AND id<>$1 AND (id=$2 OR supervisor_id=$1 OR ($2::uuid IS NOT NULL AND supervisor_id=$2))
        ORDER BY CASE WHEN id=$2 THEN 0 WHEN supervisor_id=$1 THEN 1 ELSE 2 END, name LIMIT 12`, [me.id, me.supervisor_id])).rows
      const assignments = (await query(`SELECT a.id,a.title,a.status,a.due_date,m.member_role FROM assignments a
        JOIN assignment_members m ON m.assignment_id=a.id AND m.user_id=$1
        WHERE a.status<>'Completed' ORDER BY a.due_date NULLS LAST LIMIT 5`, [me.id])).rows
      const tasks = (await query(`SELECT t.id,t.title,t.status,t.due_date,a.title assignment_title FROM assignment_tasks t
        JOIN assignments a ON a.id=t.assignment_id
        WHERE t.owner_id=$1 AND t.archived_at IS NULL AND t.status<>'Completed' ORDER BY t.due_date NULLS LAST LIMIT 5`, [me.id])).rows
      res.json({people, assignments, tasks})
    } catch (error) { next(error) }
  })

  app.post('/api/onboarding/welcomed', authenticate, async (req, res, next) => {
    try {
      await query('UPDATE users SET onboarding_welcomed_at=COALESCE(onboarding_welcomed_at,NOW()),onboarding_started_at=COALESCE(onboarding_started_at,NOW()) WHERE id=$1', [req.user.id])
      res.json({ok: true})
    } catch (error) { next(error) }
  })

  app.post('/api/onboarding/steps/:key', authenticate, async (req, res, next) => {
    try {
      const key = z.enum(MARKABLE).safeParse(req.params.key)
      if (!key.success) return res.status(400).json({error: 'Unknown step.'})
      await query('INSERT INTO user_onboarding_steps(user_id,step_key) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user.id, key.data])
      res.json({ok: true})
    } catch (error) { next(error) }
  })

  app.post('/api/onboarding/dismiss', authenticate, async (req, res, next) => {
    try {
      await query('UPDATE users SET onboarding_checklist_dismissed_at=NOW() WHERE id=$1', [req.user.id])
      res.json({ok: true})
    } catch (error) { next(error) }
  })

  // "Show the welcome again" from the profile menu: the welcome, and the checklist for two weeks.
  app.post('/api/onboarding/replay', authenticate, async (req, res, next) => {
    try {
      await query('UPDATE users SET onboarding_welcomed_at=NULL,onboarding_checklist_dismissed_at=NULL,onboarding_started_at=NOW() WHERE id=$1', [req.user.id])
      res.json({ok: true})
    } catch (error) { next(error) }
  })
}
