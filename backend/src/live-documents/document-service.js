// Live report documents on the server: who may edit or read them, creating them, storing
// the state the collab server sends, section sync, edit log and snapshots.
import * as Y from 'yjs'
import { assignmentDocumentRole } from '../assignment-report-role.js'
import { isManagementRole } from '../auth.js'
import { query, transaction } from '../db.js'
import { canAccessAssignment, canManageResearch, canManageUser, isImmediateSupervisorOf, isOrganisationScopeRole, isTeamScopeRole } from '../scope.js'
import { YDOC_FIELD, jsonToHtml, jsonToText, jsonToYdocState, listSections, ydocStateToJson, ydocToJson } from './render.js'
import { documentFromTemplate } from './schema/template-mapping.js'

const TASK_REPORT = { kind: 'task_report', entityType: 'assignment_task' }
export const ASSIGNMENT_REPORT = { kind: 'assignment_report', entityType: 'generated_document' }
// An assignment report in one of these stages is read-only (the generated-documents rule).
export const ASSIGNMENT_REPORT_LOCKED_STATUSES = ['Submitted', 'Under Review', 'Approved', 'Final']
export const RESEARCH_REPORT = { kind: 'research_report', entityType: 'research_project' }
// A research report whose latest version is in one of these is read-only (the research rule).
export const RESEARCH_REPORT_LOCKED_STATUSES = ['Submitted', 'Approved']
export const MEETING_MINUTES = { kind: 'meeting_minutes', entityType: 'meeting' }
// Minutes whose latest version is in one of these are read-only (the meetings rule).
export const MEETING_MINUTES_LOCKED_STATUSES = ['Submitted', 'Approved']
const SNAPSHOT_INTERVAL = "interval '30 minutes'"
// A user's edits belong to one edit-log session until they pause for this long.
const EDIT_SESSION_GAP = "interval '30 minutes'"
const SECTION_TITLE_MAX = 300
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode })

const loadTask = async (taskId) =>
  (await query('SELECT id, assignment_id, owner_id, reviewer_id, status, contribution_status FROM assignment_tasks WHERE id=$1', [taskId]))
    .rows[0]

/** The manager half of the task-report edit rule (`PATCH …/contribution`). */
const isAuthorisedManager = async (user, assignmentId, ownerId) =>
  Boolean(ownerId) &&
  isManagementRole(user.role) &&
  (await canAccessAssignment(user, assignmentId)) &&
  (await canManageUser(user, ownerId))

/** Access to a task's report, ignoring the document lock. */
const taskReportAccess = async (user, task) => {
  if (!user?.id || !task) return 'none'
  if (task.owner_id === user.id) return 'edit'
  if (await isAuthorisedManager(user, task.assignment_id, task.owner_id)) return 'edit'
  if (task.reviewer_id === user.id) return 'read'
  return (await canAccessAssignment(user, task.assignment_id)) ? 'read' : 'none'
}

export const loadAssignmentReport = async (reportId, run = query) =>
  (
    await run(
      `SELECT id, context, context_id, created_by, reviewer_id, status, title, template_id
         FROM generated_documents WHERE id=$1`,
      [reportId],
    )
  ).rows[0]

/**
 * Access to an assignment report, ignoring the document lock (spec 7.4). Readers are whoever may
 * open the report today (System Admin, its author, its reviewer, anyone who may open the
 * assignment). Editors are the union of today's per-section rules: the author, the Assignment
 * Lead, an authorised manager and every section owner.
 */
export const assignmentReportAccess = async (user, report) => {
  if (!user?.id || !report || report.context !== 'Assignment') return 'none'
  if (report.created_by === user.id) return 'edit'
  const readable =
    user.role === 'System Admin' || report.reviewer_id === user.id || (await canAccessAssignment(user, report.context_id))
  if (!readable) return 'none'
  if (['Lead', 'Manager'].includes(await assignmentDocumentRole(user, report))) return 'edit'
  // A section owner of the stored report, or of a section of its live document.
  const ownsSection = await query(
    `SELECT 1 FROM generated_document_sections WHERE document_id=$1 AND owner_id=$2
     UNION ALL
     SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id
      WHERE d.kind='assignment_report' AND d.entity_type='generated_document' AND d.entity_id=$1
        AND s.owner_id=$2 AND s.removed_at IS NULL
     LIMIT 1`,
    [report.id, user.id],
  )
  return ownsSection.rowCount ? 'edit' : 'read'
}

/** The author, the Assignment Lead or an authorised manager: they hold the report-level actions (7.4a). */
const isAssignmentReportOwnerOrManager = async (user, report) =>
  Boolean(user?.id && report && report.context === 'Assignment') &&
  (report.created_by === user.id || ['Lead', 'Manager'].includes(await assignmentDocumentRole(user, report)))

export const isAssignmentReportLocked = (report) => ASSIGNMENT_REPORT_LOCKED_STATUSES.includes(report.status)

const loadResearchProject = async (projectId, run = query) =>
  (await run('SELECT id, title, lead_id, status FROM research_projects WHERE id=$1', [projectId])).rows[0]

/** The lead, a manager who may manage the project, or the lead's immediate manager: the report-level actions (7.4a). */
const isResearchReportOwnerOrManager = async (user, project) => {
  if (!user?.id || !project) return false
  if (project.lead_id === user.id) return true
  if (isOrganisationScopeRole(user.role)) return true
  if (isTeamScopeRole(user.role) && (await canManageResearch(user, project.id))) return true
  return isImmediateSupervisorOf(user.id, project.lead_id)
}

/**
 * Access to a research report, ignoring the document lock (spec 7.4): the lead, collaborators
 * other than reviewers and managers who may manage the project edit; assigned reviewers, and
 * collaborators taking the Reviewer role, read.
 */
const researchReportAccess = async (user, project) => {
  if (!user?.id || !project) return 'none'
  if (await isResearchReportOwnerOrManager(user, project)) return 'edit'
  const member = (
    await query(
      `SELECT (SELECT COALESCE(role, 'Researcher') FROM research_collaborators WHERE project_id=$1 AND user_id=$2) AS collaborator_role,
              EXISTS (SELECT 1 FROM research_reviewers WHERE project_id=$1 AND reviewer_id=$2 AND active=TRUE) AS reviewer`,
      [project.id, user.id],
    )
  ).rows[0]
  if (member?.reviewer) return 'read'
  if (member?.collaborator_role) return member.collaborator_role === 'Reviewer' ? 'read' : 'edit'
  return 'none'
}

/** Whether the research report's latest version holds it for review or approval. */
export async function isResearchReportLocked(projectId, run = query) {
  const latest = (
    await run('SELECT status FROM research_report_versions WHERE project_id=$1 ORDER BY version_number DESC LIMIT 1', [projectId])
  ).rows[0]
  return RESEARCH_REPORT_LOCKED_STATUSES.includes(latest?.status)
}

const loadMeeting = async (meetingId, run = query) =>
  (await run('SELECT id, title, created_by FROM meetings WHERE id=$1', [meetingId])).rows[0]

// The meetings module owns its access rules; loaded on use, as it imports this module's users.
const meetingRules = () => import('../meetings/meetings-routes.js')

/** Whoever may manage the meeting (organiser, chair, secretary or an authorised manager): the report-level actions (7.4a). */
const isMeetingMinutesOwnerOrManager = async (user, meeting) => {
  if (!user?.id || !meeting) return false
  return (await meetingRules()).meetingManage(user, meeting.id)
}

/** Minutes access, ignoring the lock (spec 7.4): meeting managers edit; anyone else who may open the meeting reads. */
const meetingMinutesAccess = async (user, meeting) => {
  if (!user?.id || !meeting) return 'none'
  const rules = await meetingRules()
  if (await rules.meetingManage(user, meeting.id)) return 'edit'
  return (await rules.meetingAccess(user, meeting.id)) ? 'read' : 'none'
}

/** Whether the meeting's latest minutes version is held for review or approved. */
export async function isMeetingMinutesLocked(meetingId, run = query) {
  const latest = (
    await run('SELECT status FROM meeting_minutes WHERE meeting_id=$1 ORDER BY version_no DESC LIMIT 1', [meetingId])
  ).rows[0]
  return MEETING_MINUTES_LOCKED_STATUSES.includes(latest?.status)
}

export const MEMO = { kind: 'memo', entityType: 'memo' }
// A memo in one of these is read-only (in review, or approved and published).
export const MEMO_LOCKED_STATUSES = ['In Review', 'Approved']
// A new memo's body: the "Memo" template's sections without Subject, which is a header field.
export const MEMO_SECTIONS = [
  { key: 'purpose', title: 'Purpose' },
  { key: 'background', title: 'Background' },
  { key: 'details', title: 'Details' },
  { key: 'action', title: 'Action required' },
]

export const loadMemo = async (memoId, run = query) =>
  (await run('SELECT * FROM memos WHERE id=$1', [memoId])).rows[0]

/** The memo's author, or a manager authorised over the author: they edit the memo and hold its actions. */
export const isMemoOwnerOrManager = async (user, memo) => {
  if (!user?.id || !memo) return false
  if (memo.author_id === user.id) return true
  return isManagementRole(user.role) && canManageUser(user, memo.author_id)
}

/** Memo access, ignoring the lock: the author and an authorised manager edit; the approvers read. */
export const memoAccess = async (user, memo) => {
  if (!user?.id || !memo) return 'none'
  if (await isMemoOwnerOrManager(user, memo)) return 'edit'
  const approver = await query('SELECT 1 FROM memo_approvers WHERE memo_id=$1 AND approver_id=$2', [memo.id, user.id])
  return approver.rowCount ? 'read' : 'none'
}

/**
 * Inserts a memo's live document and its first state (the four starting sections), in the
 * caller's transaction, right after the memo row. Returns the document.
 */
export async function insertMemoDocument(client, memo, { createdBy }) {
  const state = jsonToYdocState(documentFromTemplate(MEMO_SECTIONS))
  const inserted = (
    await client.query(
      `INSERT INTO documents(kind, entity_type, entity_id, title, template_id, status, locked, owner_id, created_by)
       VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8)
       RETURNING *`,
      [MEMO.kind, MEMO.entityType, memo.id, String(memo.subject).slice(0, 300), memo.status,
        MEMO_LOCKED_STATUSES.includes(memo.status), memo.author_id, createdBy ?? memo.author_id],
    )
  ).rows[0]
  await writeState(client, inserted.id, renderState(state), createdBy ?? memo.author_id)
  return inserted
}

/** The memo's live document (every memo has one from creation). */
export async function findMemoDocument(memoId, run = query) {
  return (await run('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [MEMO.kind, MEMO.entityType, memoId])).rows[0]
}

const isTaskLocked = (task) => task.contribution_status !== 'Draft' || ['Completed', 'Blocked'].includes(task.status)

/** An active template a task report may use (an Assignment template); throws 400 or 422. */
const loadActiveTemplate = async (templateId) => {
  const template = (await query('SELECT id, context, sections, template_key, version, governance_status FROM document_templates WHERE id=$1 AND active=TRUE', [templateId])).rows[0]
  if (!template) throw httpError(400, 'Template not found.')
  return template
}

export async function findTaskReportTemplate(templateId) {
  const template = await loadActiveTemplate(templateId)
  if (template.context !== 'Assignment') throw httpError(422, 'Task reports can only use assignment templates.')
  return template
}

/**
 * An active template the report may change to; throws 400 or 422. An assignment report takes an
 * approved Assignment template that is not a task-report template (as `apply-template` does).
 */
export async function findReportTemplate(document, templateId) {
  if (document?.kind === MEETING_MINUTES.kind) throw httpError(422, 'Meeting minutes do not use templates.')
  if (document?.kind === MEMO.kind) throw httpError(422, 'Memos do not use templates.')
  if (document?.kind === RESEARCH_REPORT.kind) {
    const template = await loadActiveTemplate(templateId)
    if (template.context !== 'Research') throw httpError(422, 'Research reports can only use research templates.')
    return template
  }
  const template = await findTaskReportTemplate(templateId)
  if (document?.kind === ASSIGNMENT_REPORT.kind) {
    if (String(template.template_key ?? '').startsWith('task-') || !['Standard', 'Approved'].includes(template.governance_status)) {
      throw httpError(422, 'Assignment reports can only use approved assignment report templates.')
    }
  }
  return template
}

const findDocument = async (kind, entityType, entityId) =>
  (await query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [kind, entityType, entityId])).rows[0]

/** The stored columns for a Yjs state and its validated JSON. */
const render = (state, json) => ({
  ydoc: Buffer.from(state),
  contentJson: JSON.stringify(json),
  text: jsonToText(json),
  html: jsonToHtml(json),
  sections: listSections(json),
})

/**
 * Everything stored for the union of `incoming` and the `stored` state. Yjs states are CRDTs, so
 * the union does not depend on which arrived first. Only what `stored` has beyond `incoming`
 * (usually nothing but its delete set) is applied on top of `incoming`, in a garbage-collecting
 * Y.Doc; Y.mergeUpdates is not used because it keeps content one side has already collected,
 * which would make the stored state grow with every store.
 */
const renderMerged = (stored, incoming) => {
  const ydoc = new Y.Doc()
  try {
    Y.applyUpdate(ydoc, incoming)
    let changed = false
    if (stored?.length) {
      ydoc.on('update', () => {
        changed = true
      })
      Y.applyUpdate(ydoc, Y.diffUpdate(stored, Y.encodeStateVector(ydoc)))
    }
    return render(changed ? Y.encodeStateAsUpdate(ydoc) : incoming, ydocToJson(ydoc))
  } finally {
    ydoc.destroy()
  }
}

/** Everything stored for a Yjs state. */
const renderState = (state) => render(state, ydocStateToJson(state))

/** Writes document_state and syncs the section rows. */
const writeState = async (client, documentId, rendered, userId) => {
  await client.query(
    `INSERT INTO document_state(document_id, ydoc, content_json, content_text, html, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, $5, NOW(), $6)
     ON CONFLICT (document_id) DO UPDATE SET
       ydoc=EXCLUDED.ydoc, content_json=EXCLUDED.content_json, content_text=EXCLUDED.content_text,
       html=EXCLUDED.html, updated_at=NOW(), updated_by=EXCLUDED.updated_by`,
    [documentId, rendered.ydoc, rendered.contentJson, rendered.text, rendered.html, userId ?? null],
  )
  await syncSections(client, documentId, rendered.sections)
}

/**
 * Inserts new sections, updates title and position (and un-removes sections that come back),
 * and marks sections no longer in the document as removed. Rows are never deleted: they carry
 * owner, status and approval.
 */
const syncSections = async (client, documentId, outline) => {
  // A repeated id (a client bug) is tracked once, at its first position.
  const seen = new Set()
  const sections = outline.filter(({ sectionId }) => sectionId && !seen.has(sectionId) && seen.add(sectionId))
  const ids = sections.map((section) => section.sectionId)
  await client.query(
    `INSERT INTO document_sections(id, document_id, title, position, word_count)
     SELECT id, $1, title, position, word_count FROM unnest($2::uuid[], $3::text[], $4::int[], $5::int[]) AS incoming(id, title, position, word_count)
     ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, position=EXCLUDED.position, word_count=EXCLUDED.word_count, removed_at=NULL
       WHERE document_sections.document_id=EXCLUDED.document_id
         AND (document_sections.title, document_sections.position, document_sections.word_count, document_sections.removed_at)
             IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.position, EXCLUDED.word_count, NULL::timestamptz)`,
    [
      documentId,
      ids,
      sections.map((section) => section.title.slice(0, SECTION_TITLE_MAX)),
      sections.map((_section, index) => index),
      sections.map((section) => Number(section.words) || 0),
    ],
  )
  await client.query(
    'UPDATE document_sections SET removed_at=NOW() WHERE document_id=$1 AND removed_at IS NULL AND NOT (id = ANY($2::uuid[]))',
    [documentId, ids],
  )
}

/**
 * Returns the task's report document, creating it (and its first state, from the template)
 * when the user may edit the report. An existing document is returned to anyone who may read it.
 */
export async function getOrCreateTaskReportDocument(user, assignmentId, taskId, { templateId } = {}) {
  const task = await loadTask(taskId)
  if (!task || task.assignment_id !== String(assignmentId).toLowerCase()) throw httpError(404, 'Task not found.')
  const access = await taskReportAccess(user, task)
  const existing = await findDocument(TASK_REPORT.kind, TASK_REPORT.entityType, taskId)
  if (existing) {
    if (access === 'none') throw httpError(403, 'You cannot open this task report.')
    return existing
  }
  if (access !== 'edit') throw httpError(403, 'Only the task owner or their manager can start this task report.')
  if (!task.owner_id) throw httpError(409, 'Assign the task before starting its report.')

  // A report written before live documents starts from its own content, converted as the
  // migration does (whichever runs first); a template can be chosen afterwards.
  // Imported here: the migration module imports this one.
  const { migrateTaskReport } = await import('./task-report-migration.js')
  const migrated = await migrateTaskReport(taskId, { createdBy: user.id })
  if (migrated.document) return migrated.document

  let templateSections = []
  if (templateId) {
    const template = await findTaskReportTemplate(templateId)
    templateSections = Array.isArray(template.sections) ? template.sections : []
  }
  const state = jsonToYdocState(documentFromTemplate(templateSections))
  return transaction(async (client) => (await insertTaskReportDocument(client, taskId, { templateId, createdBy: user.id, state })).document)
}

/**
 * Inserts a task's report document and its first state, in the caller's transaction. Returns
 * `{ document, created }`: when the task already has one (made at the same moment by someone
 * else), that one stands and `created` is false.
 */
export async function insertTaskReportDocument(client, taskId, { id = null, templateId = null, createdBy, state }) {
  // Lock and re-read the task: a submit or reassignment committed before this point is seen here,
  // and one after it waits for this commit, so the Task 2 trigger then finds the new document.
  const current = (
    await client.query('SELECT owner_id, status, contribution_status FROM assignment_tasks WHERE id=$1 FOR SHARE', [taskId])
  ).rows[0]
  if (!current) throw httpError(404, 'Task not found.')
  if (!current.owner_id) throw httpError(409, 'Assign the task before starting its report.')
  const inserted = (
    await client.query(
      `INSERT INTO documents(id, kind, entity_type, entity_id, template_id, locked, owner_id, created_by)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (kind, entity_type, entity_id) DO NOTHING
       RETURNING *`,
      [id, TASK_REPORT.kind, TASK_REPORT.entityType, taskId, templateId ?? null, isTaskLocked(current), current.owner_id, createdBy ?? current.owner_id],
    )
  ).rows[0]
  if (!inserted) {
    const document = (
      await client.query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [TASK_REPORT.kind, TASK_REPORT.entityType, taskId])
    ).rows[0]
    return { document, created: false }
  }
  await writeState(client, inserted.id, renderState(state), createdBy ?? current.owner_id)
  return { document: inserted, created: true }
}

/** The id of a task's live report document, or null when the task has none yet. */
export async function findTaskReportDocumentId(taskId, client) {
  const run = client ? (sql, params) => client.query(sql, params) : query
  const row = (await run('SELECT id FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [TASK_REPORT.kind, TASK_REPORT.entityType, taskId])).rows[0]
  return row?.id ?? null
}

/** The id of an assignment report's live document, or null when it has none yet. */
export async function findAssignmentReportDocumentId(reportId, client) {
  const run = client ? (sql, params) => client.query(sql, params) : query
  const row = (
    await run('SELECT id FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, reportId])
  ).rows[0]
  return row?.id ?? null
}

/**
 * Returns the assignment report's live document, creating it from the report's stored sections
 * (each keeps its id as the section id, so owners, comments and the submit write-back follow it).
 * Anyone who may read the report may create it: the content is the stored report, converted
 * as it is, and a report submitted before live documents must open for its reviewer too.
 */
export async function getOrCreateAssignmentReportDocument(user, reportId) {
  const report = await loadAssignmentReport(reportId)
  if (!report || report.context !== 'Assignment') throw httpError(404, 'Assignment report not found.')
  const access = await assignmentReportAccess(user, report)
  if (access === 'none') throw httpError(403, 'You cannot open this assignment report.')
  const existing = await findDocument(ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, report.id)
  if (existing) return existing
  // Imported here: the migration module imports this one.
  const { migrateAssignmentReport } = await import('./assignment-report-migration.js')
  return (await migrateAssignmentReport(report.id, { createdBy: user.id })).document
}

/**
 * Inserts an assignment report's live document and its first state, in the caller's transaction,
 * and copies each stored section's owner and status onto its live section. Returns
 * `{ document, created }`; when the report already has one, that one stands.
 */
export async function insertAssignmentReportDocument(client, reportId, { id = null, createdBy = null, state }) {
  // Lock and re-read the report: a submit committed before this point is seen here, and one
  // after it waits for this commit, so the lock trigger then finds the new document.
  const report = (
    await client.query('SELECT id, created_by, status, template_id, title FROM generated_documents WHERE id=$1 FOR SHARE', [reportId])
  ).rows[0]
  if (!report) throw httpError(404, 'Assignment report not found.')
  const author = createdBy ?? report.created_by
  const inserted = (
    await client.query(
      `INSERT INTO documents(id, kind, entity_type, entity_id, title, template_id, locked, owner_id, created_by)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (kind, entity_type, entity_id) DO NOTHING
       RETURNING *`,
      [id, ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, report.id, String(report.title ?? '').slice(0, 300), report.template_id ?? null,
        isAssignmentReportLocked(report), report.created_by, author],
    )
  ).rows[0]
  if (!inserted) {
    const document = (
      await client.query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, report.id])
    ).rows[0]
    return { document, created: false }
  }
  await writeState(client, inserted.id, renderState(state), author)
  await client.query(
    `UPDATE document_sections live SET owner_id=stored.owner_id, status=stored.section_status
       FROM generated_document_sections stored
      WHERE live.document_id=$1 AND stored.document_id=$2 AND live.id=stored.id`,
    [inserted.id, report.id],
  )
  return { document: inserted, created: true }
}

/** The id of a research report's live document, or null when it has none yet. */
export async function findResearchReportDocumentId(projectId, client) {
  const run = client ? (sql, params) => client.query(sql, params) : query
  const row = (
    await run('SELECT id FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, projectId])
  ).rows[0]
  return row?.id ?? null
}

/**
 * Returns the research report's live document, creating it from the project's stored report
 * sections (each keeps its id as the section id). Anyone who may read the report may create it,
 * as for assignment reports.
 */
export async function getOrCreateResearchReportDocument(user, projectId) {
  const project = await loadResearchProject(projectId)
  if (!project) throw httpError(404, 'Research project not found.')
  const access = await researchReportAccess(user, project)
  if (access === 'none') throw httpError(403, 'You cannot open this research report.')
  const existing = await findDocument(RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, project.id)
  if (existing) return existing
  const { migrateResearchReport } = await import('./research-report-migration.js')
  return (await migrateResearchReport(project.id, { createdBy: user.id })).document
}

/**
 * Inserts a research report's live document and its first state, in the caller's transaction,
 * and copies each stored section's owner onto its live section. Returns `{ document, created }`.
 */
export async function insertResearchReportDocument(client, projectId, { id = null, createdBy = null, state }) {
  // Lock the project: a submit (which locks it too) is then either seen here or sees this document.
  const project = (await client.query('SELECT id, title, lead_id FROM research_projects WHERE id=$1 FOR UPDATE', [projectId])).rows[0]
  if (!project) throw httpError(404, 'Research project not found.')
  const author = createdBy ?? project.lead_id
  const inserted = (
    await client.query(
      `INSERT INTO documents(id, kind, entity_type, entity_id, title, template_id, locked, owner_id, created_by)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, NULL, $6, $7, $8)
       ON CONFLICT (kind, entity_type, entity_id) DO NOTHING
       RETURNING *`,
      [id, RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, project.id, `${project.title} — Research Report`.slice(0, 300),
        await isResearchReportLocked(project.id, (sql, params) => client.query(sql, params)), project.lead_id, author],
    )
  ).rows[0]
  if (!inserted) {
    const document = (
      await client.query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, project.id])
    ).rows[0]
    return { document, created: false }
  }
  await writeState(client, inserted.id, renderState(state), author)
  await client.query(
    `UPDATE document_sections live SET owner_id=stored.owner_id
       FROM research_report_sections stored
      WHERE live.document_id=$1 AND stored.project_id=$2 AND live.id=stored.id`,
    [inserted.id, project.id],
  )
  return { document: inserted, created: true }
}

/** The id of a meeting's live minutes document, or null when it has none yet. */
export async function findMeetingMinutesDocumentId(meetingId, client) {
  const run = client ? (sql, params) => client.query(sql, params) : query
  const row = (
    await run('SELECT id FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [MEETING_MINUTES.kind, MEETING_MINUTES.entityType, meetingId])
  ).rows[0]
  return row?.id ?? null
}

/**
 * Returns the meeting's live minutes document, creating it from the latest stored minutes version
 * (generate the minutes first). Anyone who may read the minutes may create it, as for reports.
 */
export async function getOrCreateMeetingMinutesDocument(user, meetingId) {
  const meeting = await loadMeeting(meetingId)
  if (!meeting) throw httpError(404, 'Meeting not found.')
  const access = await meetingMinutesAccess(user, meeting)
  if (access === 'none') throw httpError(403, 'You cannot open these minutes.')
  const existing = await findDocument(MEETING_MINUTES.kind, MEETING_MINUTES.entityType, meeting.id)
  if (existing) return existing
  const { migrateMeetingMinutes } = await import('./minutes-migration.js')
  const outcome = await migrateMeetingMinutes(meeting.id, { createdBy: user.id })
  if (outcome.status === 'none') throw httpError(409, 'Generate the minutes before opening them.')
  return outcome.document
}

/** Inserts a meeting's live minutes document and its first state, in the caller's transaction. Returns `{ document, created }`. */
export async function insertMeetingMinutesDocument(client, meetingId, { id = null, createdBy = null, state }) {
  // Lock the meeting: a submit (which locks its minutes row) is then either seen here or sees this document.
  const meeting = (await client.query('SELECT id, title, created_by FROM meetings WHERE id=$1 FOR UPDATE', [meetingId])).rows[0]
  if (!meeting) throw httpError(404, 'Meeting not found.')
  const author = createdBy ?? meeting.created_by
  const inserted = (
    await client.query(
      `INSERT INTO documents(id, kind, entity_type, entity_id, title, template_id, locked, owner_id, created_by)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, NULL, $6, $7, $8)
       ON CONFLICT (kind, entity_type, entity_id) DO NOTHING
       RETURNING *`,
      [id, MEETING_MINUTES.kind, MEETING_MINUTES.entityType, meeting.id, `${meeting.title} — Minutes`.slice(0, 300),
        await isMeetingMinutesLocked(meeting.id, (sql, params) => client.query(sql, params)), meeting.created_by, author],
    )
  ).rows[0]
  if (!inserted) {
    const document = (
      await client.query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [MEETING_MINUTES.kind, MEETING_MINUTES.entityType, meeting.id])
    ).rows[0]
    return { document, created: false }
  }
  await writeState(client, inserted.id, renderState(state), author)
  return { document: inserted, created: true }
}

/** 'edit', 'read' or 'none'. A locked document is never editable. */
export async function documentAccess(user, documentId) {
  const document = (await query('SELECT id, kind, entity_type, entity_id, locked FROM documents WHERE id=$1', [documentId])).rows[0]
  if (!document) return 'none'
  let access = 'none'
  if (document.kind === TASK_REPORT.kind && document.entity_type === TASK_REPORT.entityType) {
    access = await taskReportAccess(user, await loadTask(document.entity_id))
  } else if (document.kind === ASSIGNMENT_REPORT.kind && document.entity_type === ASSIGNMENT_REPORT.entityType) {
    access = await assignmentReportAccess(user, await loadAssignmentReport(document.entity_id))
  } else if (document.kind === RESEARCH_REPORT.kind && document.entity_type === RESEARCH_REPORT.entityType) {
    access = await researchReportAccess(user, await loadResearchProject(document.entity_id))
  } else if (document.kind === MEETING_MINUTES.kind && document.entity_type === MEETING_MINUTES.entityType) {
    access = await meetingMinutesAccess(user, await loadMeeting(document.entity_id))
  } else if (document.kind === MEMO.kind && document.entity_type === MEMO.entityType) {
    access = await memoAccess(user, await loadMemo(document.entity_id))
  }
  return access === 'edit' && document.locked ? 'read' : access
}

/** The report owner, or a manager authorised over that owner. Only they change template, restore or submit. */
export async function isReportOwnerOrManager(user, documentRow) {
  if (!user?.id || !documentRow) return false
  if (documentRow.owner_id === user.id) return true
  if (documentRow.kind === ASSIGNMENT_REPORT.kind && documentRow.entity_type === ASSIGNMENT_REPORT.entityType) {
    return isAssignmentReportOwnerOrManager(user, await loadAssignmentReport(documentRow.entity_id))
  }
  if (documentRow.kind === RESEARCH_REPORT.kind && documentRow.entity_type === RESEARCH_REPORT.entityType) {
    return isResearchReportOwnerOrManager(user, await loadResearchProject(documentRow.entity_id))
  }
  if (documentRow.kind === MEETING_MINUTES.kind && documentRow.entity_type === MEETING_MINUTES.entityType) {
    return isMeetingMinutesOwnerOrManager(user, await loadMeeting(documentRow.entity_id))
  }
  if (documentRow.kind === MEMO.kind && documentRow.entity_type === MEMO.entityType) {
    return isMemoOwnerOrManager(user, await loadMemo(documentRow.entity_id))
  }
  if (documentRow.kind !== TASK_REPORT.kind || documentRow.entity_type !== TASK_REPORT.entityType) return false
  const task = await loadTask(documentRow.entity_id)
  return Boolean(task) && isAuthorisedManager(user, task.assignment_id, documentRow.owner_id)
}

// Stores of one document run one at a time in this process; the row lock covers other processes.
const storeQueues = new Map()
const inDocumentQueue = (documentId, work) => {
  const run = (storeQueues.get(documentId) ?? Promise.resolve()).then(work)
  const tail = run.catch(() => {})
  storeQueues.set(documentId, tail)
  tail.then(() => {
    if (storeQueues.get(documentId) === tail) storeQueues.delete(documentId)
  })
  return run
}

/**
 * Stores the state the collab server holds: document_state, sections and the edit log in one
 * transaction, then a periodic snapshot when one is due.
 *
 * The incoming state is merged with the stored one under a row lock. Yjs states are CRDTs, so
 * the merge is their union: an older state stored after a newer one can never undo the newer.
 * Editor ids that are not existing users are ignored, so the edit log never blocks the store.
 * Resolves once the state is committed; a failed periodic snapshot is only logged.
 */
/**
 * Files the report's current text in the Document Repository as a working draft. The API's
 * repository worker renders it; one waiting job per document is enough, since it reads the
 * latest saved text when it runs.
 */
async function queueRepositoryDraft(client, documentId, editorId) {
  const waiting = await client.query(
    "SELECT 1 FROM repository_sync_queue WHERE job_kind='live_report_draft' AND entity_id=$1 AND status IN('pending','retry') LIMIT 1",
    [documentId],
  )
  if (waiting.rowCount) return
  const editor = (await client.query('SELECT id,name,email,role FROM users WHERE id=$1', [editorId])).rows[0]
  if (!editor) return
  await client.query(
    "INSERT INTO repository_sync_queue(job_kind,entity_id,parent_id,requested_by,actor_snapshot) VALUES('live_report_draft',$1,NULL,$2,$3::jsonb)",
    [documentId, editor.id, JSON.stringify(editor)],
  )
}

export async function storeDocumentState(documentId, state, editorUserIds = []) {
  const candidates = (editorUserIds ?? [])
    .filter((id) => typeof id === 'string' && UUID_PATTERN.test(id))
    .map((id) => id.toLowerCase())
  await inDocumentQueue(documentId, () => transaction(async (client) => {
    const stored = (await client.query('SELECT ydoc FROM document_state WHERE document_id=$1 FOR UPDATE', [documentId])).rows[0]
    // A submitted (locked) document stays exactly as submitted. Edits the collab server took
    // just before the lock reached it would otherwise be stored after the submit, under the
    // reviewer's eyes; they stay in the editors' offline copies and come back when unlocked.
    // (A submit holds this row lock while it locks the document, so this sees its outcome.)
    if ((await client.query('SELECT locked FROM documents WHERE id=$1', [documentId])).rows[0]?.locked) {
      console.warn(`Not stored: document ${documentId} is locked.`)
      return
    }
    const rendered = renderMerged(stored?.ydoc, state)
    const known = new Set(
      (await client.query('SELECT id FROM users WHERE id = ANY($1::uuid[])', [candidates])).rows.map((row) => row.id),
    )
    const editors = candidates.filter((id) => known.has(id))
    await writeState(client, documentId, rendered, editors.at(-1) ?? null)
    if (editors.length) await queueRepositoryDraft(client, documentId, editors.at(-1))
    if (editors.length) {
      await client.query(
        `INSERT INTO document_edit_log(document_id, user_id, session_started_at, first_edit_at, last_edit_at, edit_count)
         SELECT $1, u.id, COALESCE((
           SELECT max(log.session_started_at) FROM document_edit_log log
            WHERE log.document_id=$1 AND log.user_id=u.id AND log.last_edit_at > NOW() - ${EDIT_SESSION_GAP}
         ), NOW()), NOW(), NOW(), 1
         FROM users u
         WHERE u.id = ANY($2::uuid[])
         ON CONFLICT (document_id, user_id, session_started_at)
         DO UPDATE SET last_edit_at=NOW(), edit_count=document_edit_log.edit_count + 1`,
        [documentId, [...new Set(editors)]],
      )
    }
  }))
  try {
    await maybePeriodicSnapshot(documentId)
  } catch (error) {
    console.error(`Periodic snapshot failed for document ${documentId}:`, error)
  }
}

/**
 * The stored state with its whole content replaced by the content of `replacement`. The result
 * is a successor of `stored` (it deletes what `stored` holds), not an unrelated state, so an
 * editor that still holds the old state cannot bring old text back when it syncs; only edits
 * the old state never had (for example a client's unsynced offline edits) can come back.
 */
const replacedState = (stored, replacement) => {
  const ydoc = new Y.Doc()
  const source = new Y.Doc()
  try {
    if (stored?.length) Y.applyUpdate(ydoc, stored)
    Y.applyUpdate(source, replacement)
    const fragment = ydoc.getXmlFragment(YDOC_FIELD)
    ydoc.transact(() => {
      fragment.delete(0, fragment.length)
      fragment.insert(0, source.getXmlFragment(YDOC_FIELD).toArray().map((node) => node.clone()))
    })
    return render(Y.encodeStateAsUpdate(ydoc), ydocToJson(ydoc))
  } finally {
    ydoc.destroy()
    source.destroy()
  }
}

/** Overwrites document_state with the replacement, inside the caller's transaction. */
const writeReplacement = async (client, documentId, state, editorUserId) => {
  const stored = (await client.query('SELECT ydoc FROM document_state WHERE document_id=$1 FOR UPDATE', [documentId])).rows[0]
  if (!stored) throw httpError(404, 'Document not found.')
  const userId = typeof editorUserId === 'string' && UUID_PATTERN.test(editorUserId) ? editorUserId.toLowerCase() : null
  const known = userId && (await client.query('SELECT 1 FROM users WHERE id=$1', [userId])).rowCount
  await writeState(client, documentId, replacedState(stored.ydoc, state), known ? userId : null)
}

/**
 * Replaces the document's content wholesale: unlike storeDocumentState, the stored content is
 * not merged with the incoming one. Runs in the same per-document queue and row lock as stores.
 * It does not tell the collab server, which may still hold the old document in memory: other
 * processes use resetLiveDocument; the collab process uses replaceDocumentState in collab.js.
 */
export async function overwriteDocumentState(documentId, state, editorUserId) {
  await inDocumentQueue(documentId, () =>
    transaction((client) => writeReplacement(client, documentId, state, editorUserId)))
}

/**
 * Replaces the document's content (snapshot restore, template change) from any process, and
 * tells the collab server in the same transaction (`document_reset`, delivered on commit). The
 * collab server then closes every connection to the document and drops it from memory without
 * storing it, so reconnecting editors load the replacement. Edits it had not stored yet are
 * lost on the server; an editor still holding them as new content merges them back when it
 * reconnects (accepted).
 */
export async function resetLiveDocument(documentId, state, editorUserId) {
  await inDocumentQueue(documentId, () => transaction(async (client) => {
    await writeReplacement(client, documentId, state, editorUserId)
    await client.query("SELECT pg_notify('document_reset', $1)", [String(documentId).toLowerCase()])
  }))
}

const insertSnapshot = async (client, documentId, reason, userId) => {
  // The document row lock serialises snapshot numbering.
  await client.query('SELECT 1 FROM documents WHERE id=$1 FOR UPDATE', [documentId])
  const { rows } = await client.query(
    `INSERT INTO document_snapshots(document_id, number, reason, ydoc, content_json, html, created_by, template_id)
     SELECT s.document_id,
            COALESCE((SELECT max(number) FROM document_snapshots WHERE document_id=s.document_id), 0) + 1,
            $2, s.ydoc, s.content_json, s.html, $3, d.template_id
       FROM document_state s
       JOIN documents d ON d.id=s.document_id
      WHERE s.document_id=$1
     RETURNING id, number, html`,
    [documentId, reason, userId ?? null],
  )
  return rows[0] ?? null
}

/**
 * Records a numbered copy of the current state. With `client`, it runs inside the caller's
 * transaction (which then holds the document row lock until it commits).
 */
export async function createSnapshot(documentId, reason, userId, { client } = {}) {
  const snapshot = client
    ? await insertSnapshot(client, documentId, reason, userId)
    : await transaction((own) => insertSnapshot(own, documentId, reason, userId))
  if (!snapshot) throw httpError(404, 'Document not found.')
  return snapshot
}

/**
 * Takes a periodic snapshot when the last snapshot (or, with none, the document's creation)
 * is more than 30 minutes old and the state has changed since. Returns whether it took one.
 */
export async function maybePeriodicSnapshot(documentId) {
  const dueSql = `SELECT s.updated_by
       FROM document_state s
       JOIN documents d ON d.id=s.document_id
       CROSS JOIN LATERAL (
         SELECT COALESCE((SELECT max(created_at) FROM document_snapshots WHERE document_id=d.id), d.created_at) AS since
       ) last
      WHERE s.document_id=$1
        AND last.since < NOW() - ${SNAPSHOT_INTERVAL}
        AND s.updated_at > last.since`
  // Runs after every store, so check without locking first; re-check under the lock.
  if (!(await query(dueSql, [documentId])).rowCount) return false
  return transaction(async (client) => {
    await client.query('SELECT 1 FROM documents WHERE id=$1 FOR UPDATE', [documentId])
    const due = await client.query(dueSql, [documentId])
    if (!due.rowCount) return false
    return Boolean(await insertSnapshot(client, documentId, 'periodic', due.rows[0].updated_by))
  })
}
