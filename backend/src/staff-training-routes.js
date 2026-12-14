import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {canManageUser, isOrganisationScopeRole, managedUserIds} from './scope.js'

// Feature 11: training and qualifications register. Staff record their own training;
// managers see and record it for the people in their reporting line.
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date from the date picker.')
const entrySchema = z.object({
  userId: z.string().uuid(),
  title: z.string().trim().min(3).max(240),
  trainingType: z.enum(['Course', 'Certification', 'Workshop', 'Conference', 'Degree', 'Other']).default('Course'),
  provider: z.string().trim().max(200).default(''),
  completedOn: dateOnly.nullable().default(null),
  expiresOn: dateOnly.nullable().default(null),
  certificateRef: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(2000).default(''),
}).superRefine((v, ctx) => {
  if (v.completedOn && v.expiresOn && v.expiresOn < v.completedOn) ctx.addIssue({code: 'custom', path: ['expiresOn'], message: 'The expiry date cannot be before the completion date.'})
})

// Expiry is judged on Nairobi dates: expired, expiring within 90 days, or current.
const selectEntries = `SELECT t.*,to_char(t.completed_on,'YYYY-MM-DD') completed_day,to_char(t.expires_on,'YYYY-MM-DD') expires_day,
    u.name user_name,u.role user_role,u.division user_division,r.name recorded_by_name,
    CASE WHEN t.expires_on IS NULL THEN 'No expiry'
      WHEN t.expires_on < (now() AT TIME ZONE 'Africa/Nairobi')::date THEN 'Expired'
      WHEN t.expires_on <= (now() AT TIME ZONE 'Africa/Nairobi')::date + 90 THEN 'Expiring soon'
      ELSE 'Current' END expiry_state
  FROM staff_training t JOIN users u ON u.id=t.user_id JOIN users r ON r.id=t.recorded_by`

async function visibleUserIds(user) {
  if (isOrganisationScopeRole(user.role)) return null // everyone
  const ids = new Set([user.id])
  for (const id of await managedUserIds(user)) ids.add(id)
  return [...ids]
}
const canRecordFor = async (user, targetId) => targetId === user.id || isOrganisationScopeRole(user.role) || await canManageUser(user, targetId)

export function registerStaffTrainingRoutes(app, {validate}) {
  app.get('/api/training', authenticate, async (req, res, next) => {
    try {
      const ids = await visibleUserIds(req.user)
      const rows = (await query(`${selectEntries} WHERE u.active=TRUE AND ($1::uuid[] IS NULL OR t.user_id=ANY($1::uuid[]))
        ORDER BY CASE WHEN t.expires_on IS NULL THEN 2 WHEN t.expires_on < now()::date THEN 0 ELSE 1 END, t.expires_on, u.name, t.completed_on DESC`, [ids])).rows
      const people = (await query(`SELECT id,name,role,division FROM users WHERE active=TRUE AND ($1::uuid[] IS NULL OR id=ANY($1::uuid[])) ORDER BY name`, [ids])).rows
      res.json({people, entries: rows, seesTeam: ids === null || ids.length > 1})
    } catch (error) { next(error) }
  })

  app.post('/api/training', authenticate, validate(entrySchema), async (req, res, next) => {
    try {
      const v = req.validated
      if (!(await canRecordFor(req.user, v.userId))) return res.status(403).json({error: 'You can record training for yourself and for people in your reporting line.'})
      const created = await transaction(async (client) => {
        const row = (await client.query(`INSERT INTO staff_training(user_id,title,training_type,provider,completed_on,expires_on,certificate_ref,notes,recorded_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [v.userId, v.title, v.trainingType, v.provider, v.completedOn, v.expiresOn, v.certificateRef, v.notes, req.user.id])).rows[0]
        await audit(client, req.user.id, 'STAFF_TRAINING_RECORDED', 'user', v.userId, {entryId: row.id, title: v.title})
        return row
      })
      res.status(201).json((await query(`${selectEntries} WHERE t.id=$1`, [created.id])).rows[0])
    } catch (error) { next(error) }
  })

  app.patch('/api/training/:id', authenticate, validate(entrySchema), async (req, res, next) => {
    try {
      const v = req.validated
      await transaction(async (client) => {
        const current = (await client.query('SELECT user_id FROM staff_training WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0]
        if (!current) throw fail(404, 'Training entry not found.')
        if (!(await canRecordFor(req.user, current.user_id)) || !(await canRecordFor(req.user, v.userId))) throw fail(403, 'You can change training only for yourself and for people in your reporting line.')
        await client.query(`UPDATE staff_training SET user_id=$2,title=$3,training_type=$4,provider=$5,completed_on=$6,expires_on=$7,certificate_ref=$8,notes=$9,updated_at=NOW() WHERE id=$1`,
          [req.params.id, v.userId, v.title, v.trainingType, v.provider, v.completedOn, v.expiresOn, v.certificateRef, v.notes])
        await audit(client, req.user.id, 'STAFF_TRAINING_UPDATED', 'user', v.userId, {entryId: req.params.id})
      })
      res.json((await query(`${selectEntries} WHERE t.id=$1`, [req.params.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.delete('/api/training/:id', authenticate, async (req, res, next) => {
    try {
      await transaction(async (client) => {
        const current = (await client.query('SELECT user_id,title FROM staff_training WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0]
        if (!current) throw fail(404, 'Training entry not found.')
        if (!(await canRecordFor(req.user, current.user_id))) throw fail(403, 'You can remove training only for yourself and for people in your reporting line.')
        await client.query('DELETE FROM staff_training WHERE id=$1', [req.params.id])
        await audit(client, req.user.id, 'STAFF_TRAINING_REMOVED', 'user', current.user_id, {entryId: req.params.id, title: current.title})
      })
      res.status(204).end()
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })
}
