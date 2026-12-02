import {query} from './db.js'
import {assignmentTaskScope} from './scope.js'

// Feature 4: compare report versions. Each working area snapshots the report when it is
// submitted for review; this route returns those snapshots and the current text in one
// shape, so the client can show what changed since any submitted version.
// Shape: { title, current: {label, sections:[{title, html}]}, versions: [{id, number, status, createdAt, createdByName, sections}] }

const TASK_FIELDS = [
  ['contribution_summary', 'Work completed'],
  ['evidence_reviewed', 'Evidence reviewed'],
  ['contribution_findings', 'Findings'],
  ['contribution_recommendations', 'Recommendations'],
  ['contribution_challenges', 'Challenges'],
  ['contribution_next_actions', 'Next actions'],
]

const asObject = (value) => (typeof value === 'string' ? JSON.parse(value) : value || {})
const orderedSections = (rows) =>
  [...(rows || [])]
    .sort((a, b) => Number(a.section_order || 0) - Number(b.section_order || 0))
    .map((row) => ({title: String(row.title || 'Section'), html: String(row.content || '')}))

export function taskReportSections(task) {
  if (!task) return []
  if (task.report_mode === 'blank' || String(task.blank_content || '').trim()) {
    return [{title: 'Report', html: String(task.blank_content || '')}]
  }
  return TASK_FIELDS.map(([field, title]) => ({title, html: String(task[field] || '')}))
}

export function registerReportVersionRoutes(app, {authenticate, loadGeneratedDocumentAccess, canAccessResearch}) {
  app.get('/api/report-versions/:area/:id', authenticate, async (req, res, next) => {
    try {
      const {area, id} = req.params
      if (area === 'assignment') {
        const {document, allowed} = await loadGeneratedDocumentAccess(req.user, id)
        if (!document) return res.status(404).json({error: 'Report not found.'})
        if (!allowed) return res.status(403).json({error: 'You cannot open this report.'})
        const current = (await query('SELECT title,content,section_order FROM generated_document_sections WHERE document_id=$1', [id])).rows
        const versions = (await query(`SELECT v.id,v.version_number,v.status,v.created_at,v.sections,u.name created_by_name
          FROM generated_document_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.document_id=$1 ORDER BY v.version_number DESC`, [id])).rows
        return res.json({
          title: document.title,
          current: {label: 'Current draft', sections: orderedSections(current)},
          versions: versions.map((v) => {
            const snapshot = asObject(v.sections)
            const rows = Array.isArray(snapshot) ? snapshot : snapshot.sections
            return {id: v.id, number: v.version_number, status: v.status, createdAt: v.created_at, createdByName: v.created_by_name, sections: orderedSections(rows)}
          }),
        })
      }
      if (area === 'research') {
        if (!(await canAccessResearch(req.user, id))) return res.status(403).json({error: 'You cannot open this research report.'})
        const project = (await query('SELECT title FROM research_projects WHERE id=$1', [id])).rows[0]
        if (!project) return res.status(404).json({error: 'Research project not found.'})
        const current = (await query('SELECT title,content,section_order FROM research_report_sections WHERE project_id=$1', [id])).rows
        const versions = (await query(`SELECT v.id,v.version_number,v.status,v.created_at,v.report_snapshot,u.name created_by_name
          FROM research_report_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.project_id=$1 ORDER BY v.version_number DESC`, [id])).rows
        return res.json({
          title: project.title,
          current: {label: 'Current draft', sections: orderedSections(current)},
          versions: versions.map((v) => ({id: v.id, number: v.version_number, status: v.status, createdAt: v.created_at, createdByName: v.created_by_name, sections: orderedSections(asObject(v.report_snapshot).sections)})),
        })
      }
      if (area === 'task') {
        const task = (await query('SELECT * FROM assignment_tasks WHERE id=$1', [id])).rows[0]
        if (!task) return res.status(404).json({error: 'Task not found.'})
        const scope = await assignmentTaskScope(req.user, task.assignment_id)
        if (!(scope.all || scope.userIds?.includes(task.owner_id) || scope.userIds?.includes(task.reviewer_id))) return res.status(403).json({error: 'You cannot open this task report.'})
        const versions = (await query(`SELECT v.id,v.version_number,v.status,v.submitted_at created_at,v.report_snapshot,u.name created_by_name
          FROM task_report_versions v LEFT JOIN users u ON u.id=v.submitted_by WHERE v.task_id=$1 ORDER BY v.version_number DESC`, [id])).rows
        return res.json({
          title: task.contribution_title || `${task.title} - Task Report`,
          current: {label: 'Current draft', sections: taskReportSections(task)},
          versions: versions.map((v) => ({id: v.id, number: v.version_number, status: v.status, createdAt: v.created_at, createdByName: v.created_by_name, sections: taskReportSections(asObject(v.report_snapshot))})),
        })
      }
      return res.status(404).json({error: 'Unknown report type.'})
    } catch (error) {
      next(error)
    }
  })
}
