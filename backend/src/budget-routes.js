import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {canManageAssignment, canManageResearch} from './scope.js'

// Feature 10: budget lines (planned and actual spending) for research projects and assignments.
// Anyone who can open the record can see its budget; the record's lead and managers edit it.
export const BUDGET_CATEGORIES = ['Staff time', 'Travel and accommodation', 'Fieldwork and data collection', 'Meetings and workshops', 'Printing and publication', 'Consultancy', 'Equipment and software', 'Other']
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const money = z.number().min(0).max(999999999999).multipleOf(0.01)
const lineSchema = z.object({
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().max(400).default(''),
  plannedAmount: money.default(0),
  actualAmount: money.default(0),
})

async function budgetAccess(user, entityType, entityId, {canAccessAssignment, canAccessResearch}) {
  if (entityType === 'assignment') {
    const row = (await query(`SELECT a.id,(SELECT user_id FROM assignment_members WHERE assignment_id=a.id AND member_role='Lead' LIMIT 1) lead_id FROM assignments a WHERE a.id=$1`, [entityId])).rows[0]
    if (!row) return {found: false}
    const canView = await canAccessAssignment(user, entityId)
    const canEdit = canView && (row.lead_id === user.id || await canManageAssignment(user, entityId))
    return {found: true, canView, canEdit}
  }
  if (entityType === 'research') {
    const row = (await query('SELECT id,lead_id FROM research_projects WHERE id=$1', [entityId])).rows[0]
    if (!row) return {found: false}
    const canView = await canAccessResearch(user, entityId)
    const canEdit = canView && (row.lead_id === user.id || ['System Admin', 'Director'].includes(user.role) || await canManageResearch(user, entityId))
    return {found: true, canView, canEdit}
  }
  return {found: false}
}

const lines = async (entityType, entityId) => (await query(`SELECT b.id,b.category,b.description,b.planned_amount::float planned,b.actual_amount::float actual,b.currency,b.updated_at,u.name updated_by_name
  FROM budget_lines b LEFT JOIN users u ON u.id=COALESCE(b.updated_by,b.created_by) WHERE b.entity_type=$1 AND b.entity_id=$2 ORDER BY b.created_at`, [entityType, entityId])).rows

export function registerBudgetRoutes(app, {validate, canAccessAssignment, canAccessResearch}) {
  const deps = {canAccessAssignment, canAccessResearch}
  const guard = async (req, needEdit) => {
    const {entityType, entityId} = req.params
    const access = await budgetAccess(req.user, entityType, entityId, deps)
    if (!access.found) throw fail(404, 'Record not found.')
    if (!access.canView) throw fail(403, 'You cannot open this record.')
    if (needEdit && !access.canEdit) throw fail(403, 'Only the lead or a manager can change this budget.')
    return access
  }
  const reply = async (req, res, status = 200) => {
    const access = await guard(req, false)
    res.status(status).json({canEdit: access.canEdit, categories: BUDGET_CATEGORIES, lines: await lines(req.params.entityType, req.params.entityId)})
  }
  const handle = (fn) => async (req, res, next) => {
    try { await fn(req, res) } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  }

  app.get('/api/budgets/:entityType/:entityId', authenticate, handle(async (req, res) => reply(req, res)))

  app.post('/api/budgets/:entityType/:entityId', authenticate, validate(lineSchema), handle(async (req, res) => {
    await guard(req, true)
    const v = req.validated
    await transaction(async (client) => {
      const created = (await client.query(`INSERT INTO budget_lines(entity_type,entity_id,category,description,planned_amount,actual_amount,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [req.params.entityType, req.params.entityId, v.category, v.description, v.plannedAmount, v.actualAmount, req.user.id])).rows[0]
      await audit(client, req.user.id, 'BUDGET_LINE_ADDED', `${req.params.entityType}`, req.params.entityId, {lineId: created.id, category: v.category, planned: v.plannedAmount, actual: v.actualAmount})
    })
    await reply(req, res, 201)
  }))

  app.patch('/api/budgets/:entityType/:entityId/:lineId', authenticate, validate(lineSchema.partial()), handle(async (req, res) => {
    await guard(req, true)
    const v = req.validated
    await transaction(async (client) => {
      const before = (await client.query('SELECT * FROM budget_lines WHERE id=$1 AND entity_type=$2 AND entity_id=$3 FOR UPDATE', [req.params.lineId, req.params.entityType, req.params.entityId])).rows[0]
      if (!before) throw fail(404, 'Budget line not found.')
      await client.query(`UPDATE budget_lines SET category=COALESCE($2,category),description=COALESCE($3,description),planned_amount=COALESCE($4,planned_amount),
        actual_amount=COALESCE($5,actual_amount),updated_by=$6,updated_at=NOW() WHERE id=$1`, [before.id, v.category ?? null, v.description ?? null, v.plannedAmount ?? null, v.actualAmount ?? null, req.user.id])
      await audit(client, req.user.id, 'BUDGET_LINE_UPDATED', `${req.params.entityType}`, req.params.entityId, {lineId: before.id, planned: [Number(before.planned_amount), v.plannedAmount], actual: [Number(before.actual_amount), v.actualAmount]})
    })
    await reply(req, res)
  }))

  app.delete('/api/budgets/:entityType/:entityId/:lineId', authenticate, handle(async (req, res) => {
    await guard(req, true)
    await transaction(async (client) => {
      const removed = (await client.query('SELECT * FROM budget_lines WHERE id=$1 AND entity_type=$2 AND entity_id=$3 FOR UPDATE', [req.params.lineId, req.params.entityType, req.params.entityId])).rows[0]
      if (!removed) throw fail(404, 'Budget line not found.')
      if (Number(removed.actual_amount) > 0) throw fail(409, 'This line has recorded spending, so it cannot be deleted. Set the planned amount to 0 instead.')
      await client.query('DELETE FROM budget_lines WHERE id=$1', [removed.id])
      await audit(client, req.user.id, 'BUDGET_LINE_DELETED', `${req.params.entityType}`, req.params.entityId, {lineId: removed.id, category: removed.category})
    })
    await reply(req, res)
  }))
}
