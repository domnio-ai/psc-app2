import {z} from 'zod'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {assignmentTaskScope} from './scope.js'

// Feature 5: review comments anchored to a passage (quoted text), with replies and resolution,
// for task, assignment and research reports. Open top-level comments block resubmission.

export const REPORT_COMMENT_AREAS = ['assignment', 'research', 'task']
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})

// Who may see the record, and who works on it (author side and reviewer side) for notifications.
export async function reportRecordAccess(user, area, id, {loadGeneratedDocumentAccess, canAccessResearch}) {
  if (area === 'assignment') {
    const {document, allowed} = await loadGeneratedDocumentAccess(user, id)
    if (!document) return {found: false}
    return {found: true, allowed, title: document.title, participants: [document.created_by, document.reviewer_id].filter(Boolean)}
  }
  if (area === 'research') {
    const project = (await query('SELECT id,title,lead_id FROM research_projects WHERE id=$1', [id])).rows[0]
    if (!project) return {found: false}
    const allowed = await canAccessResearch(user, id)
    const people = (await query(`SELECT user_id id FROM research_collaborators WHERE project_id=$1
      UNION SELECT reviewer_id FROM research_reviewers WHERE project_id=$1 AND active=TRUE`, [id])).rows.map((r) => r.id)
    return {found: true, allowed, title: project.title, participants: [project.lead_id, ...people].filter(Boolean)}
  }
  if (area === 'task') {
    const task = (await query('SELECT id,title,contribution_title,assignment_id,owner_id,reviewer_id FROM assignment_tasks WHERE id=$1', [id])).rows[0]
    if (!task) return {found: false}
    const scope = await assignmentTaskScope(user, task.assignment_id)
    const allowed = Boolean(scope.all || scope.userIds?.includes(task.owner_id) || scope.userIds?.includes(task.reviewer_id))
    return {found: true, allowed, title: task.contribution_title || task.title, participants: [task.owner_id, task.reviewer_id].filter(Boolean)}
  }
  return {found: false}
}

export async function openReportCommentCount(client, area, recordId) {
  return Number((await client.query(
    'SELECT COUNT(*)::int n FROM report_comments WHERE area=$1 AND record_id=$2 AND parent_id IS NULL AND resolved_at IS NULL',
    [area, recordId])).rows[0].n)
}

// Called by the three submit routes: a report cannot go (back) to review with open comments.
export async function assertNoOpenReportComments(client, area, recordId) {
  const open = await openReportCommentCount(client, area, recordId)
  if (open) throw fail(409, `Resolve the ${open} open review comment${open === 1 ? '' : 's'} before submitting this report.`)
}

const listThreads = async (area, id) => {
  const rows = (await query(`SELECT c.*,a.name author_name,r.name resolved_by_name FROM report_comments c
    JOIN users a ON a.id=c.author_id LEFT JOIN users r ON r.id=c.resolved_by
    WHERE c.area=$1 AND c.record_id=$2 ORDER BY c.created_at`, [area, id])).rows
  const threads = rows.filter((row) => !row.parent_id).map((row) => ({...row, replies: rows.filter((reply) => reply.parent_id === row.id)}))
  return threads.sort((a, b) => Number(Boolean(a.resolved_at)) - Number(Boolean(b.resolved_at)))
}

export function registerReportCommentRoutes(app, {authenticate, validate, loadGeneratedDocumentAccess, canAccessResearch}) {
  const deps = {loadGeneratedDocumentAccess, canAccessResearch}
  const guard = async (req) => {
    const {area, id} = req.params
    if (!REPORT_COMMENT_AREAS.includes(area)) throw fail(404, 'Unknown report type.')
    const access = await reportRecordAccess(req.user, area, id, deps)
    if (!access.found) throw fail(404, 'Report not found.')
    if (!access.allowed) throw fail(403, 'You cannot open this report.')
    return access
  }

  app.get('/api/report-comments/:area/:id', authenticate, async (req, res, next) => {
    try {
      await guard(req)
      const threads = await listThreads(req.params.area, req.params.id)
      res.json({open: threads.filter((t) => !t.resolved_at).length, threads})
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.post('/api/report-comments/:area/:id', authenticate, validate(z.object({
    sectionTitle: z.string().trim().max(240).default(''),
    quote: z.string().trim().max(1000).default(''),
    body: z.string().trim().min(1).max(4000),
    parentId: z.string().uuid().nullable().default(null),
  })), async (req, res, next) => {
    try {
      const access = await guard(req)
      const {area, id} = req.params
      const v = req.validated
      await transaction(async (client) => {
        if (v.parentId) {
          const parent = (await client.query('SELECT id,parent_id FROM report_comments WHERE id=$1 AND area=$2 AND record_id=$3', [v.parentId, area, id])).rows[0]
          if (!parent || parent.parent_id) throw fail(400, 'Reply to a comment on this report.')
        }
        const created = (await client.query(`INSERT INTO report_comments(area,record_id,section_title,quote,body,author_id,parent_id)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [area, id, v.sectionTitle, v.parentId ? '' : v.quote, v.body, req.user.id, v.parentId])).rows[0]
        const recipients = [...new Set(access.participants)].filter((userId) => userId !== req.user.id)
        for (const userId of recipients) {
          await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,event_key)
            VALUES($1,$2,$3,$4,$5,'Normal',$6) ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,
          [userId, v.parentId ? 'Reply to a review comment' : 'New review comment', `${req.user.name || 'A colleague'} on “${access.title}”: ${v.body.slice(0, 160)}`,
            area === 'task' ? 'task' : area === 'research' ? 'research' : 'assignment', id, `report-comment:${created.id}:${userId}`])
        }
        await audit(client, req.user.id, v.parentId ? 'REPORT_COMMENT_REPLIED' : 'REPORT_COMMENT_ADDED', `${area}_report`, id, {commentId: created.id, parentId: v.parentId})
      })
      const threads = await listThreads(area, id)
      res.status(201).json({open: threads.filter((t) => !t.resolved_at).length, threads})
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.patch('/api/report-comments/:area/:id/:commentId', authenticate, validate(z.object({resolved: z.boolean()})), async (req, res, next) => {
    try {
      const access = await guard(req)
      const {area, id, commentId} = req.params
      await transaction(async (client) => {
        const comment = (await client.query('SELECT * FROM report_comments WHERE id=$1 AND area=$2 AND record_id=$3 AND parent_id IS NULL FOR UPDATE', [commentId, area, id])).rows[0]
        if (!comment) throw fail(404, 'Comment not found.')
        // People working on the report, and whoever raised the comment, may resolve or reopen it.
        if (!access.participants.includes(req.user.id) && comment.author_id !== req.user.id) throw fail(403, 'Only the people working on this report can resolve its comments.')
        await client.query('UPDATE report_comments SET resolved_at=CASE WHEN $2 THEN NOW() ELSE NULL END,resolved_by=CASE WHEN $2 THEN $3::uuid ELSE NULL END WHERE id=$1', [commentId, req.validated.resolved, req.user.id])
        await audit(client, req.user.id, req.validated.resolved ? 'REPORT_COMMENT_RESOLVED' : 'REPORT_COMMENT_REOPENED', `${area}_report`, id, {commentId})
      })
      const threads = await listThreads(area, id)
      res.json({open: threads.filter((t) => !t.resolved_at).length, threads})
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })
}
