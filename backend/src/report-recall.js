// Recall: the person who submitted a report may take it back until the reviewer acts on it.
// The reviewer has acted once they start the review, comment on it, or record a decision
// (approve, return or reject); after that only the reviewer's return route opens the report.
// The recalled submission keeps its record, marked 'Recalled', and the reviewer is told.
import {audit} from './audit.js'
import {query, transaction} from './db.js'

const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const ACTED = 'The reviewer has already acted on this report, so it can no longer be recalled. Ask the reviewer to return it for changes.'

/** Whether the reviewer has commented on the report since it was submitted. */
export async function reviewerCommentedSince(client, area, recordId, reviewerId, since) {
  if (!reviewerId || !since) return false
  return (await client.query(
    'SELECT 1 FROM report_comments WHERE area=$1 AND record_id=$2 AND author_id=$3 AND created_at>=$4 LIMIT 1',
    [area, recordId, reviewerId, since])).rowCount > 0
}

/** Closes the reviewer's "ready for review" notices for the record, then tells them it was recalled. */
const tellReviewer = async (client, {reviewerId, entityType, entityId, titles, title, body}) => {
  if (!reviewerId) return
  await client.query(
    `UPDATE notifications SET read_at=COALESCE(read_at,NOW()), archived_at=COALESCE(archived_at,NOW())
      WHERE user_id=$1 AND entity_type=$2 AND entity_id=$3 AND title = ANY($4::text[])`,
    [reviewerId, entityType, entityId, titles])
  await client.query(
    'INSERT INTO notifications(user_id,title,body,entity_type,entity_id) VALUES($1,$2,$3,$4,$5)',
    [reviewerId, title, body, entityType, entityId])
}

const send = (handler) => async (req, res, next) => {
  try {
    res.json(await handler(req))
  } catch (error) {
    if (error.statusCode || error.status) return res.status(error.statusCode || error.status).json({error: error.message})
    next(error)
  }
}

export function registerReportRecallRoutes(app, {authenticate, loadGeneratedDocumentAccess}) {
  // Task report: back to draft while the reviewer has not opened, commented on or decided it.
  app.post('/api/assignments/:id/tasks/:taskId/recall-report', authenticate, send(async (req) => transaction(async (client) => {
    const task = (await client.query(
      `SELECT t.*, r.name reviewer_name FROM assignment_tasks t LEFT JOIN users r ON r.id=t.reviewer_id
        WHERE t.id=$1::uuid AND t.assignment_id=$2::uuid AND t.archived_at IS NULL FOR UPDATE OF t`,
      [req.params.taskId, req.params.id])).rows[0]
    if (!task) throw fail(404, 'Task not found.')
    if (task.contribution_status !== 'Ready for Integration') throw fail(409, 'Only a report waiting for its reviewer can be recalled.')
    const version = (await client.query(
      `SELECT * FROM task_report_versions WHERE task_id=$1 AND version_number=$2 FOR UPDATE`,
      [task.id, Number(task.contribution_report_version || 0)])).rows[0]
    const submitter = version?.submitted_by || task.owner_id
    if (req.user.id !== submitter && req.user.id !== task.owner_id) throw fail(403, 'Only the person who submitted this report can recall it.')
    if (version && version.status !== 'Submitted') throw fail(409, ACTED)
    const started = (await client.query(
      `SELECT 1 FROM assignment_history WHERE assignment_id=$1 AND action='TASK_REPORT_REVIEW_STARTED'
         AND details->>'taskId'=$2 AND details->>'reportVersion'=$3 LIMIT 1`,
      [task.assignment_id, task.id, String(Number(task.contribution_report_version || 0))])).rowCount > 0
    if (started || await reviewerCommentedSince(client, 'task', task.id, task.reviewer_id, version?.submitted_at || task.contribution_ready_at)) throw fail(409, ACTED)
    const updated = (await client.query(
      `UPDATE assignment_tasks SET contribution_status='Draft', contribution_ready_at=NULL, updated_at=NOW()
        WHERE id=$1 RETURNING *`, [task.id])).rows[0]
    if (version) await client.query("UPDATE task_report_versions SET status='Recalled' WHERE id=$1", [version.id])
    await tellReviewer(client, {
      reviewerId: task.reviewer_id, entityType: 'assignment_task', entityId: task.id,
      titles: ['Task report ready for review'],
      title: 'Task report recalled',
      body: `${req.user.name || 'The task owner'} recalled the task report for “${task.title}” before review. Nothing is needed from you until it is submitted again.`,
    })
    const details = {taskId: task.id, reportVersion: Number(task.contribution_report_version || 0), reviewerId: task.reviewer_id}
    await client.query('INSERT INTO assignment_history(assignment_id,user_id,action,details) VALUES($1,$2,$3,$4)',
      [task.assignment_id, req.user.id, 'TASK_REPORT_RECALLED', JSON.stringify(details)])
    await audit(client, req.user.id, 'TASK_REPORT_RECALLED', 'assignment_task', task.id, details)
    return updated
  })))

  // Assignment report: back to draft while it is Submitted (the reviewer has not started the review).
  app.post('/api/assignment-reports/:id/recall', authenticate, send(async (req) => {
    const {document, allowed} = await loadGeneratedDocumentAccess(req.user, req.params.id)
    if (!document || document.context !== 'Assignment') throw fail(404, 'Assignment report not found.')
    if (!allowed) throw fail(403, 'You cannot open this assignment report.')
    if (req.user.id !== document.submitted_by && req.user.id !== document.created_by) throw fail(403, 'Only the person who submitted this report can recall it.')
    return transaction(async (client) => {
      const current = (await client.query('SELECT * FROM generated_documents WHERE id=$1 FOR UPDATE', [document.id])).rows[0]
      if (current.status !== 'Submitted') throw fail(409, current.status === 'Under Review' || ['Approved', 'Final', 'Changes Requested', 'Rejected'].includes(current.status) ? ACTED : 'Only a report waiting for its reviewer can be recalled.')
      if (await reviewerCommentedSince(client, 'assignment', document.id, current.reviewer_id, current.submitted_at)) throw fail(409, ACTED)
      const recalled = (await client.query(
        "SELECT snapshot_sha256 FROM generated_document_versions WHERE document_id=$1 AND version_number=$2 AND status='Submitted'",
        [document.id, current.version])).rows[0]
      // The submitted copy is removed so the next submit records the content as it is then; the
      // audit entry keeps its fingerprint.
      await client.query("DELETE FROM generated_document_versions WHERE document_id=$1 AND version_number=$2 AND status='Submitted'", [document.id, current.version])
      const updated = (await client.query(
        `UPDATE generated_documents SET status=CASE WHEN version>1 THEN 'Revised' ELSE 'Draft' END,
           submitted_by=NULL, submitted_at=NULL, last_updated_by=$2, updated_at=NOW()
         WHERE id=$1 RETURNING *`, [document.id, req.user.id])).rows[0]
      await client.query("UPDATE assignment_report_imports SET status='Draft' WHERE document_id=$1 AND is_current=TRUE AND status='Submitted'", [document.id])
      await tellReviewer(client, {
        reviewerId: current.reviewer_id, entityType: 'generated_document', entityId: document.id,
        titles: ['Assignment report review assigned'],
        title: 'Assignment report recalled',
        body: `${req.user.name || 'The author'} recalled “${document.title}” before review. Nothing is needed from you until it is submitted again.`,
      })
      await audit(client, req.user.id, 'ASSIGNMENT_REPORT_RECALLED', 'generated_document', document.id,
        {version: current.version, reviewerId: current.reviewer_id, snapshotSha256: recalled?.snapshot_sha256 || null})
      return updated
    })
  }))

  // Research report: the submitted version is marked Recalled while the reviewer has not commented or decided.
  app.post('/api/research/:id/report/versions/:versionId/recall', authenticate, send(async (req) => transaction(async (client) => {
    const project = (await client.query('SELECT id,title,lead_id FROM research_projects WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0]
    if (!project) throw fail(404, 'Research project not found.')
    const version = (await client.query('SELECT * FROM research_report_versions WHERE id=$1 AND project_id=$2 FOR UPDATE', [req.params.versionId, project.id])).rows[0]
    if (!version) throw fail(404, 'Research report version not found.')
    if (req.user.id !== version.submitted_by && req.user.id !== project.lead_id) throw fail(403, 'Only the person who submitted this report can recall it.')
    if (version.status !== 'Submitted' || version.reviewed_at) throw fail(409, ACTED)
    if (await reviewerCommentedSince(client, 'research', project.id, version.reviewer_id, version.submitted_at)) throw fail(409, ACTED)
    const updated = (await client.query("UPDATE research_report_versions SET status='Recalled' WHERE id=$1 RETURNING *", [version.id])).rows[0]
    await client.query("UPDATE research_report_sections SET status=CASE WHEN content='' THEN 'Draft' ELSE 'In Progress' END,updated_at=NOW() WHERE project_id=$1 AND status='Ready for Review'", [project.id])
    await client.query("UPDATE research_projects SET status='Active',updated_at=NOW() WHERE id=$1", [project.id])
    await tellReviewer(client, {
      reviewerId: version.reviewer_id, entityType: 'research', entityId: project.id,
      titles: ['Research report awaiting review'],
      title: 'Research report recalled',
      body: `${req.user.name || 'The research lead'} recalled version ${version.version_number} of “${project.title}” before review. Nothing is needed from you until it is submitted again.`,
    })
    await client.query('INSERT INTO research_activity(project_id,user_id,action,details) VALUES($1,$2,$3,$4)',
      [project.id, req.user.id, 'REPORT_RECALLED', JSON.stringify({versionId: version.id, versionNumber: version.version_number})])
    await audit(client, req.user.id, 'RESEARCH_REPORT_RECALLED', 'research_report_version', version.id, {projectId: project.id, versionNumber: version.version_number})
    return updated
  })))
}
