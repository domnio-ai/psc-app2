import {z} from 'zod'
import {authenticate, isManagementRole} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'

// Feature 7: annual work plan targets per directorate. Managers set targets; assignments and
// research projects are linked to them; progress counts linked work that is completed.
export const WORK_PLAN_EDITORS = ['System Admin', 'Director', 'Deputy Director']
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date from the date picker.')
const targetSchema = z.object({
  planYear: z.number().int().min(2020).max(2100),
  directorate: z.string().trim().min(2).max(160),
  title: z.string().trim().min(4).max(240),
  description: z.string().trim().max(4000).default(''),
  measure: z.string().trim().min(3).max(240).default('Pieces of work completed'),
  targetValue: z.number().int().min(1).max(100000),
  dueDate: dateOnly.nullable().default(null),
  ownerId: z.string().uuid().nullable().default(null),
})

// One row per target with counts of linked work and of linked work that is completed.
const targetsSql = `SELECT t.*,to_char(t.due_date,'YYYY-MM-DD') due_day,o.name owner_name,
    COUNT(l.id)::int linked,
    COUNT(l.id) FILTER (WHERE (l.entity_type='assignment' AND a.status='Completed') OR (l.entity_type='research' AND r.status IN('Completed','Archived')))::int completed
  FROM work_plan_targets t LEFT JOIN users o ON o.id=t.owner_id
  LEFT JOIN work_plan_links l ON l.target_id=t.id
  LEFT JOIN assignments a ON l.entity_type='assignment' AND a.id=l.entity_id
  LEFT JOIN research_projects r ON l.entity_type='research' AND r.id=l.entity_id`

export function registerWorkPlanRoutes(app, {validate}) {
  app.get('/api/work-plan', authenticate, async (req, res, next) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear()
      const targets = (await query(`${targetsSql} WHERE t.plan_year=$1 GROUP BY t.id,o.name ORDER BY t.directorate,t.code`, [year])).rows
      const years = (await query('SELECT DISTINCT plan_year FROM work_plan_targets ORDER BY plan_year DESC')).rows.map((r) => r.plan_year)
      res.json({year, years, canEdit: WORK_PLAN_EDITORS.includes(req.user.role), canLink: isManagementRole(req.user.role), targets})
    } catch (error) { next(error) }
  })

  app.get('/api/work-plan/:id/links', authenticate, async (req, res, next) => {
    try {
      res.json((await query(`SELECT l.id,l.entity_type,l.entity_id,
          COALESCE(a.title,r.title) title,COALESCE(a.status,r.status) status,
          COALESCE(to_char(a.due_date,'YYYY-MM-DD'),to_char(r.end_date,'YYYY-MM-DD')) due_day
        FROM work_plan_links l LEFT JOIN assignments a ON l.entity_type='assignment' AND a.id=l.entity_id
        LEFT JOIN research_projects r ON l.entity_type='research' AND r.id=l.entity_id
        WHERE l.target_id=$1 ORDER BY l.created_at`, [req.params.id])).rows)
    } catch (error) { next(error) }
  })

  // Work that could be linked: assignments and research not yet linked to this target.
  app.get('/api/work-plan/:id/candidates', authenticate, async (req, res, next) => {
    try {
      const rows = (await query(`SELECT 'assignment' entity_type,id entity_id,title,status FROM assignments
          WHERE id NOT IN (SELECT entity_id FROM work_plan_links WHERE target_id=$1 AND entity_type='assignment')
        UNION ALL SELECT 'research',id,title,status FROM research_projects
          WHERE id NOT IN (SELECT entity_id FROM work_plan_links WHERE target_id=$1 AND entity_type='research')
        ORDER BY title LIMIT 400`, [req.params.id])).rows
      res.json(rows)
    } catch (error) { next(error) }
  })

  app.post('/api/work-plan', authenticate, validate(targetSchema), async (req, res, next) => {
    try {
      if (!WORK_PLAN_EDITORS.includes(req.user.role)) return res.status(403).json({error: 'Only a Director, Deputy Director or System Admin can set work plan targets.'})
      const v = req.validated
      const row = await transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`work-plan-${v.planYear}`])
        const next = Number((await client.query('SELECT COUNT(*)::int+1 n FROM work_plan_targets WHERE plan_year=$1', [v.planYear])).rows[0].n)
        const code = `WP-${v.planYear}-${String(next).padStart(2, '0')}`
        const created = (await client.query(`INSERT INTO work_plan_targets(plan_year,directorate,code,title,description,measure,target_value,due_date,owner_id,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [v.planYear, v.directorate, code, v.title, v.description, v.measure, v.targetValue, v.dueDate, v.ownerId, req.user.id])).rows[0]
        await audit(client, req.user.id, 'WORK_PLAN_TARGET_CREATED', 'work_plan_target', created.id, {code, directorate: v.directorate})
        return created
      })
      res.status(201).json((await query(`${targetsSql} WHERE t.id=$1 GROUP BY t.id,o.name`, [row.id])).rows[0])
    } catch (error) { next(error) }
  })

  app.patch('/api/work-plan/:id', authenticate, validate(targetSchema.partial().extend({status: z.enum(['Active', 'Achieved', 'Dropped']).optional()})), async (req, res, next) => {
    try {
      if (!WORK_PLAN_EDITORS.includes(req.user.role)) return res.status(403).json({error: 'Only a Director, Deputy Director or System Admin can change work plan targets.'})
      const v = req.validated
      const map = {directorate: 'directorate', title: 'title', description: 'description', measure: 'measure', targetValue: 'target_value', dueDate: 'due_date', ownerId: 'owner_id', status: 'status'}
      const sets = []
      const values = [req.params.id]
      for (const [key, column] of Object.entries(map)) if (v[key] !== undefined) { values.push(v[key]); sets.push(`${column}=$${values.length}`) }
      if (!sets.length) return res.status(400).json({error: 'Nothing to change.'})
      await transaction(async (client) => {
        const updated = (await client.query(`UPDATE work_plan_targets SET ${sets.join(',')},updated_at=NOW() WHERE id=$1 RETURNING id`, values)).rows[0]
        if (!updated) throw fail(404, 'Target not found.')
        await audit(client, req.user.id, 'WORK_PLAN_TARGET_UPDATED', 'work_plan_target', req.params.id, {fields: Object.keys(v)})
      })
      res.json((await query(`${targetsSql} WHERE t.id=$1 GROUP BY t.id,o.name`, [req.params.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.post('/api/work-plan/:id/links', authenticate, validate(z.object({entityType: z.enum(['assignment', 'research']), entityId: z.string().uuid()})), async (req, res, next) => {
    try {
      if (!isManagementRole(req.user.role)) return res.status(403).json({error: 'Only managers can link work to the work plan.'})
      const {entityType, entityId} = req.validated
      await transaction(async (client) => {
        const target = (await client.query('SELECT id,code FROM work_plan_targets WHERE id=$1', [req.params.id])).rows[0]
        if (!target) throw fail(404, 'Target not found.')
        const exists = (await client.query(`SELECT 1 FROM ${entityType === 'assignment' ? 'assignments' : 'research_projects'} WHERE id=$1`, [entityId])).rowCount
        if (!exists) throw fail(404, 'That work item was not found.')
        await client.query('INSERT INTO work_plan_links(target_id,entity_type,entity_id,linked_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [target.id, entityType, entityId, req.user.id])
        await audit(client, req.user.id, 'WORK_PLAN_LINK_ADDED', 'work_plan_target', target.id, {entityType, entityId})
      })
      res.status(201).json((await query(`${targetsSql} WHERE t.id=$1 GROUP BY t.id,o.name`, [req.params.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.delete('/api/work-plan/:id/links/:linkId', authenticate, async (req, res, next) => {
    try {
      if (!isManagementRole(req.user.role)) return res.status(403).json({error: 'Only managers can change work plan links.'})
      await transaction(async (client) => {
        const removed = (await client.query('DELETE FROM work_plan_links WHERE id=$1 AND target_id=$2 RETURNING entity_type,entity_id', [req.params.linkId, req.params.id])).rows[0]
        if (!removed) throw fail(404, 'Link not found.')
        await audit(client, req.user.id, 'WORK_PLAN_LINK_REMOVED', 'work_plan_target', req.params.id, removed)
      })
      res.json((await query(`${targetsSql} WHERE t.id=$1 GROUP BY t.id,o.name`, [req.params.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })
}
