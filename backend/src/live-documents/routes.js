// HTTP API for live report documents: open or create a task report, section owner and status,
// template change, snapshots, image assets and the submit snapshot. Content itself is edited
// through the collab server; template change and restore only record a snapshot here and return
// what the editor applies as one Yjs transaction.
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { authenticate } from '../auth.js'
import { config } from '../config.js'
import { query, transaction } from '../db.js'
import { canAccessAssignment } from '../scope.js'
import { flushLiveDocument } from './store-flush.js'
import { assignmentReportContributors, documentContributors } from './contributors.js'
import { sanitizeStoredReportHtml, sanitizeTaskReportHtml } from '../task-report-formatting.js'
import { exportFileName, reportSectionsOfHtml } from './export.js'
import { memoExportHeading, registerMemoRoutes } from './memo-routes.js'
import { ASSET_MAX_BYTES, ASSET_TYPES, IMAGE_SIGNATURES, assetPath, assetUrl, writeAssetFile } from './assets.js'
import {
  ASSIGNMENT_REPORT,
  createSnapshot,
  documentAccess,
  findReportTemplate,
  getOrCreateAssignmentReportDocument,
  assignmentReportAccess,
  loadAssignmentReport,
  getOrCreateMeetingMinutesDocument,
  getOrCreateResearchReportDocument,
  getOrCreateTaskReportDocument,
  isReportOwnerOrManager,
  MEETING_MINUTES,
  MEMO,
  RESEARCH_REPORT,
} from './document-service.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SECTION_STATUSES = ['Not Started', 'In Progress', 'Ready', 'Needs Changes', 'Complete']
const ASSET_TOKEN = { issuer: 'psc-app2', audience: 'psc-app2-asset', expiresIn: '1h' }
const ASSET_CACHE_CONTROL = 'private, max-age=3600'
export { ASSET_MAX_BYTES, ASSET_TYPES }

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const uuid = z.string().regex(UUID_PATTERN)
const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {})
  if (!result.success) return res.status(400).json({ error: 'Please correct the submitted information.', details: result.error.flatten() })
  req.validated = result.data
  next()
}

/** Every route parameter must be a UUID; anything else is a route that does not exist. */
const uuidParams = (req, res, next) =>
  Object.values(req.params).every((value) => UUID_PATTERN.test(value)) ? next() : res.status(404).json({ error: 'Not found.' })

/** Wraps a handler: errors with a statusCode become that response, others go to the app error handler. */
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next)
  } catch (error) {
    // A failure while streaming a file: the response has started, so it can only be cut off.
    if (res.headersSent) return res.destroy()
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message })
    next(error)
  }
}

const loadDocument = async (id) => (await query('SELECT * FROM documents WHERE id=$1', [id])).rows[0]

/**
 * The document and the user's access to it, or throws: 404 when there is no such document,
 * 403 without access. `need`: 'read', 'edit' (editor of the report) or 'owner' (report owner or
 * authorised manager). A locked document refuses 'edit' and 'owner' with 409 to the people who
 * could otherwise change it; documentAccess already reports 'read' to editors of a locked document.
 */
const requireDocument = async (user, id, need = 'read') => {
  const document = await loadDocument(id)
  if (!document) throw httpError(404, 'Document not found.')
  const access = await documentAccess(user, document.id)
  if (access === 'none') throw httpError(403, 'You cannot open this document.')
  if (need === 'read') return { document, access }
  const ownerOrManager = await isReportOwnerOrManager(user, document)
  const allowed = need === 'owner' ? ownerOrManager : access === 'edit' || (document.locked && ownerOrManager)
  if (!allowed) throw httpError(403, need === 'owner' ? 'Only the report owner or their manager can do this.' : 'You can only read this document.')
  if (document.locked) throw httpError(409, 'This report is locked: it has been submitted for review.')
  return { document, access, ownerOrManager }
}

const assetToken = (userId, documentId) => jwt.sign({ doc: documentId }, config.jwtSecret, { ...ASSET_TOKEN, subject: userId })

const documentView = async (user, document, access) => {
  const sections = await query(
    `SELECT id, title, position, owner_id, status FROM document_sections
      WHERE document_id=$1 AND removed_at IS NULL ORDER BY position`,
    [document.id],
  )
  return {
    id: document.id,
    kind: document.kind,
    title: document.title,
    ownerId: document.owner_id,
    templateId: document.template_id,
    // The template's style (font, heading and accent colours) for the editor page.
    templateStyle: document.template_id
      ? (await query('SELECT style FROM document_templates WHERE id=$1', [document.template_id])).rows[0]?.style || {}
      : {},
    locked: document.locked,
    access,
    sections: sections.rows.map(sectionView),
    collabUrl: '/collab',
    documentName: `document:${document.id}`,
    assetToken: assetToken(user.id, document.id),
  }
}

const sectionView = (row) => ({ id: row.id, title: row.title, position: row.position, ownerId: row.owner_id, status: row.status })

/** Largest image copied into a submitted report (the PDF renderer takes images up to 8 MB). */
const INLINE_IMAGE_MAX_BYTES = 8 * 1024 * 1024
const ASSET_SRC_ATTRIBUTE = /\ssrc="\/api\/documents\/([0-9a-f-]{36})\/assets\/([0-9a-f-]{36})"/gi

/**
 * The document's HTML with its own images copied in as data: URLs. A submitted report (reviewer
 * preview, version record, PDF) is read outside the editor, where the asset links cannot load:
 * they need the editor's asset token. Only this document's assets are copied; any other image
 * link stays as it is.
 */
export async function inlineLiveDocumentImages(documentId, html, run = query) {
  const ids = [...String(html).matchAll(ASSET_SRC_ATTRIBUTE)]
    .filter((match) => match[1].toLowerCase() === String(documentId).toLowerCase())
    .map((match) => match[2].toLowerCase())
  if (!ids.length) return html
  const { rows } = await run('SELECT id, mime_type, sha256 FROM document_assets WHERE document_id=$1 AND id = ANY($2::uuid[])', [documentId, [...new Set(ids)]])
  const dataUrls = new Map()
  for (const asset of rows) {
    const bytes = await fs.readFile(assetPath(String(documentId), asset.sha256)).catch(() => null)
    if (bytes && bytes.length <= INLINE_IMAGE_MAX_BYTES) dataUrls.set(String(asset.id).toLowerCase(), `data:${asset.mime_type};base64,${bytes.toString('base64')}`)
  }
  return String(html).replace(ASSET_SRC_ATTRIBUTE, (attribute, docId, assetId) =>
    docId.toLowerCase() === String(documentId).toLowerCase() && dataUrls.has(assetId.toLowerCase())
      ? ` src="${dataUrls.get(assetId.toLowerCase())}"`
      : attribute)
}

/** Streams an asset of the document after the caller has checked read access. */
const sendAsset = async (res, documentId, assetId) => {
  const asset = (
    await query('SELECT document_id, mime_type, bytes, sha256 FROM document_assets WHERE id=$1 AND document_id=$2', [assetId, documentId])
  ).rows[0]
  if (!asset) throw httpError(404, 'Image not found.')
  const file = assetPath(asset.document_id, asset.sha256)
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) throw httpError(404, 'Image not found.')
  res.set({
    'Content-Type': asset.mime_type,
    'Content-Length': String(stat.size),
    'Cache-Control': ASSET_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
  })
  await pipeline(createReadStream(file), res)
}

/** The active user an asset token was issued to for this document; throws 401/403. */
const userForAssetToken = async (token, documentId) => {
  let payload
  try {
    payload = jwt.verify(String(token), config.jwtSecret, { issuer: ASSET_TOKEN.issuer, audience: ASSET_TOKEN.audience })
  } catch {
    throw httpError(401, 'This image link has expired. Reload the document.')
  }
  if (typeof payload.doc !== 'string' || payload.doc.toLowerCase() !== documentId.toLowerCase()) {
    throw httpError(403, 'This image link is for another document.')
  }
  if (typeof payload.sub !== 'string' || !UUID_PATTERN.test(payload.sub)) throw httpError(401, 'This image link is not valid.')
  const user = (await query('SELECT id, role, division, supervisor_id FROM users WHERE id=$1 AND active=TRUE', [payload.sub])).rows[0]
  if (!user) throw httpError(401, 'This image link is not valid.')
  return user
}

/**
 * Image reads with `?access=<assetToken>` (an <img> cannot send the Authorization header).
 * Must be registered before the app's protected-upload middleware, which authenticates every
 * /api/documents path with the bearer token. Without `access` the request carries on to the
 * bearer-authenticated route registered by registerLiveDocumentRoutes.
 */
export function registerLiveDocumentAssetAccess(app) {
  app.get(
    '/api/documents/:id/assets/:assetId',
    (req, res, next) => (req.query.access === undefined ? next('route') : next()),
    uuidParams,
    route(async (req, res) => {
      const user = await userForAssetToken(req.query.access, req.params.id)
      if ((await documentAccess(user, req.params.id)) === 'none') throw httpError(403, 'You cannot open this document.')
      await sendAsset(res, req.params.id, req.params.assetId)
    }),
  )
}

const createSchema = z.object({ templateId: uuid.optional() })
const sectionSchema = z
  .object({ ownerId: uuid.nullable().optional(), status: z.enum(SECTION_STATUSES).optional() })
  .refine((body) => body.ownerId !== undefined || body.status !== undefined, { message: 'Nothing to change.' })
const templateChangeSchema = z.object({ templateId: uuid })
const manualSnapshotSchema = z.object({ reason: z.literal('manual') })

const EXPORT_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
}

/** The export's document control with "Prepared by" naming each contributor and what they did. */
export const withContributors = (metadata, contributors) => {
  if (!contributors.length) return metadata
  const preparedBy = contributors.map((person) => `${person.name} (${person.role}: ${person.contribution})`).join('; ')
  const entries = Object.entries(metadata).filter(([key]) => key !== 'Prepared by')
  const at = Math.min(2, entries.length)
  return Object.fromEntries([...entries.slice(0, at), ['Prepared by', preparedBy], ...entries.slice(at)])
}

/** Title and document-control lines of an export. */
const exportHeading = async (document) => {
  if (document.kind === 'task_report') {
    const task = (
      await query(
        `SELECT t.title, t.contribution_title, a.title AS assignment_title, u.name AS owner_name
           FROM assignment_tasks t JOIN assignments a ON a.id=t.assignment_id LEFT JOIN users u ON u.id=t.owner_id
          WHERE t.id=$1`,
        [document.entity_id],
      )
    ).rows[0]
    if (task) {
      return {
        title: String(task.contribution_title || `${task.title} - Task Report`).slice(0, 300),
        metadata: {
          Assignment: task.assignment_title,
          Task: task.title,
          'Prepared by': task.owner_name || 'Task owner',
          Status: document.locked ? 'Submitted for review' : 'Draft',
          Date: new Date().toISOString().slice(0, 10),
        },
      }
    }
  }
  if (document.kind === ASSIGNMENT_REPORT.kind) {
    const report = (
      await query(
        `SELECT d.title, d.reference, d.version, d.status, d.classification, a.id AS assignment_id, a.title AS assignment_title, a.division
           FROM generated_documents d LEFT JOIN assignments a ON a.id=d.context_id
          WHERE d.id=$1`,
        [document.entity_id],
      )
    ).rows[0]
    if (report) {
      return {
        title: String(report.title || 'Assignment Report').slice(0, 300),
        metadata: {
          Reference: report.reference,
          'Assignment Title': report.assignment_title,
          Division: report.division,
          Version: report.version == null ? null : String(report.version),
          Status: report.status,
          Classification: report.classification,
          Date: new Date().toISOString().slice(0, 10),
        },
      }
    }
  }
  if (document.kind === RESEARCH_REPORT.kind) {
    const project = (
      await query(
        `SELECT p.title, p.status, u.name AS lead_name,
                (SELECT MAX(version_number) FROM research_report_versions v WHERE v.project_id=p.id) AS version
           FROM research_projects p LEFT JOIN users u ON u.id=p.lead_id WHERE p.id=$1`,
        [document.entity_id],
      )
    ).rows[0]
    if (project) {
      return {
        title: `${project.title} — Research Report`.slice(0, 300),
        metadata: {
          'Research Project': project.title,
          'Research Lead': project.lead_name,
          Version: project.version == null ? null : String(project.version),
          Status: document.locked ? 'Submitted for review' : 'Draft',
          Date: new Date().toISOString().slice(0, 10),
        },
      }
    }
  }
  if (document.kind === MEETING_MINUTES.kind) {
    const meeting = (
      await query(
        `SELECT m.title, m.start_at, organiser.name AS organiser_name, chair.name AS chair_name,
                (SELECT MAX(version_no) FROM meeting_minutes mm WHERE mm.meeting_id=m.id) AS version
           FROM meetings m LEFT JOIN users organiser ON organiser.id=m.created_by LEFT JOIN users chair ON chair.id=m.chair_id
          WHERE m.id=$1`,
        [document.entity_id],
      )
    ).rows[0]
    if (meeting) {
      return {
        title: `${meeting.title} — Minutes`.slice(0, 300),
        metadata: {
          Meeting: meeting.title,
          'Meeting date': meeting.start_at ? new Date(meeting.start_at).toISOString().slice(0, 10) : null,
          Chair: meeting.chair_name || meeting.organiser_name,
          Version: meeting.version == null ? null : String(meeting.version),
          Status: document.locked ? 'Submitted for review' : 'Draft',
          Date: new Date().toISOString().slice(0, 10),
        },
      }
    }
  }
  if (document.kind === MEMO.kind) {
    const heading = await memoExportHeading(document)
    if (heading) return heading
  }
  return { title: document.title || 'Report', metadata: { Date: new Date().toISOString().slice(0, 10) } }
}

/** Whether `user` may own a section of a research report: its lead or a collaborator. */
const isResearchMember = async (user, projectId) =>
  (
    await query(
      'SELECT 1 FROM research_projects p WHERE p.id=$1 AND (p.lead_id=$2 OR EXISTS (SELECT 1 FROM research_collaborators WHERE project_id=p.id AND user_id=$2))',
      [projectId, user.id],
    )
  ).rowCount > 0

/** The assignment a document belongs to (a section owner must be able to open it). */
const assignmentOfDocument = async (document) => {
  if (document.kind === ASSIGNMENT_REPORT.kind) {
    return (await query("SELECT context_id FROM generated_documents WHERE id=$1 AND context='Assignment'", [document.entity_id])).rows[0]?.context_id ?? null
  }
  return (await query('SELECT assignment_id FROM assignment_tasks WHERE id=$1', [document.entity_id])).rows[0]?.assignment_id ?? null
}

/**
 * `exportReport(format, { title, metadata, sections })` builds a 'docx' or 'pdf' file with the
 * app's existing builders and returns its bytes.
 */
export function registerLiveDocumentRoutes(app, { exportReport = null } = {}) {
  registerMemoRoutes(app, { exportReport, documentView, inlineImages: inlineLiveDocumentImages })

  app.post(
    '/api/assignments/:assignmentId/tasks/:taskId/report-document',
    authenticate,
    uuidParams,
    validate(createSchema),
    route(async (req, res) => {
      const { taskId } = req.params
      const existed = (await query("SELECT 1 FROM documents WHERE kind='task_report' AND entity_type='assignment_task' AND entity_id=$1", [taskId]))
        .rowCount
      const document = await getOrCreateTaskReportDocument(req.user, req.params.assignmentId, taskId, req.validated)
      const access = await documentAccess(req.user, document.id)
      res.status(existed ? 200 : 201).json(await documentView(req.user, document, access))
    }),
  )

  // Who prepared an assignment report and what each did, for the reader's document control.
  app.get(
    '/api/assignment-reports/:id/contributors',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const report = await loadAssignmentReport(req.params.id)
      if (!report) throw httpError(404, 'Report not found.')
      if ((await assignmentReportAccess(req.user, report)) === 'none') throw httpError(403, 'You cannot open this report.')
      res.json({ contributors: await assignmentReportContributors(report.id) })
    }),
  )

  app.post(
    '/api/assignment-reports/:id/report-document',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const existed = (
        await query('SELECT 1 FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, req.params.id])
      ).rowCount
      const document = await getOrCreateAssignmentReportDocument(req.user, req.params.id)
      const access = await documentAccess(req.user, document.id)
      res.status(existed ? 200 : 201).json(await documentView(req.user, document, access))
    }),
  )

  app.post(
    '/api/research/:id/report-document',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const existed = (
        await query('SELECT 1 FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, req.params.id])
      ).rowCount
      const document = await getOrCreateResearchReportDocument(req.user, req.params.id)
      const access = await documentAccess(req.user, document.id)
      res.status(existed ? 200 : 201).json(await documentView(req.user, document, access))
    }),
  )

  app.post(
    '/api/meetings/:id/minutes-document',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const existed = (
        await query('SELECT 1 FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [MEETING_MINUTES.kind, MEETING_MINUTES.entityType, req.params.id])
      ).rowCount
      const document = await getOrCreateMeetingMinutesDocument(req.user, req.params.id)
      const access = await documentAccess(req.user, document.id)
      res.status(existed ? 200 : 201).json(await documentView(req.user, document, access))
    }),
  )

  // Ids that are not live documents fall through to the knowledge-document route of the same path.
  app.get(
    '/api/documents/:id',
    authenticate,
    route(async (req, res, next) => {
      const document = UUID_PATTERN.test(req.params.id) ? await loadDocument(req.params.id) : null
      if (!document) return next()
      const access = await documentAccess(req.user, document.id)
      if (access === 'none') throw httpError(403, 'You cannot open this document.')
      res.json(await documentView(req.user, document, access))
    }),
  )

  app.patch(
    '/api/documents/:id/sections/:sectionId',
    authenticate,
    uuidParams,
    validate(sectionSchema),
    route(async (req, res) => {
      const { ownerId, status } = req.validated
      const { document, ownerOrManager } = await requireDocument(req.user, req.params.id, 'edit')
      if (ownerId !== undefined && !ownerOrManager) throw httpError(403, 'Only the report owner or their manager can assign sections.')
      if (ownerId) {
        const owner = (await query('SELECT id, role, division, supervisor_id FROM users WHERE id=$1 AND active=TRUE', [ownerId])).rows[0]
        if (!owner) throw httpError(400, 'Choose an active user as the section owner.')
        if (document.kind === MEETING_MINUTES.kind) {
          const { meetingAccess } = await import('../meetings/meetings-routes.js')
          if (!(await meetingAccess(owner, document.entity_id))) {
            throw httpError(422, 'The section owner must be able to open this meeting.')
          }
        } else if (document.kind === RESEARCH_REPORT.kind) {
          if (!(await isResearchMember(owner, document.entity_id))) {
            throw httpError(422, 'The section owner must be the research lead or a collaborator.')
          }
        } else {
          const assignmentId = await assignmentOfDocument(document)
          if (!assignmentId || !(await canAccessAssignment(owner, assignmentId))) {
            throw httpError(422, 'The section owner must be able to open this assignment.')
          }
        }
      }
      const updated = await query(
        `UPDATE document_sections
            SET owner_id=CASE WHEN $3 THEN $4::uuid ELSE owner_id END, status=COALESCE($5, status)
          WHERE id=$1 AND document_id=$2 AND removed_at IS NULL
          RETURNING id, title, position, owner_id, status`,
        [req.params.sectionId, document.id, ownerId !== undefined, ownerId ?? null, status ?? null],
      )
      if (!updated.rowCount) throw httpError(404, 'Section not found.')
      // An assignment report keeps its stored section's owner and status in step (they decide
      // who may edit it, and the report workspace shows them).
      if (document.kind === ASSIGNMENT_REPORT.kind) {
        await query(
          `UPDATE generated_document_sections
              SET owner_id=CASE WHEN $3 THEN $4::uuid ELSE owner_id END, section_status=COALESCE($5, section_status), updated_by=$6, updated_at=NOW()
            WHERE id=$1 AND document_id=$2`,
          [req.params.sectionId, document.entity_id, ownerId !== undefined, ownerId ?? null, status ?? null, req.user.id],
        )
      }
      // A research report keeps its stored section's owner (the research workspace shows it).
      if (document.kind === RESEARCH_REPORT.kind && ownerId !== undefined) {
        await query(
          'UPDATE research_report_sections SET owner_id=$3, updated_by=$4, updated_at=NOW() WHERE id=$1 AND project_id=$2',
          [req.params.sectionId, document.entity_id, ownerId ?? null, req.user.id],
        )
      }
      res.json(sectionView(updated.rows[0]))
    }),
  )

  app.post(
    '/api/documents/:id/template-change',
    authenticate,
    uuidParams,
    validate(templateChangeSchema),
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id, 'owner')
      const template = await findReportTemplate(document, req.validated.templateId)
      // The snapshot is the undo point: it must hold everything the editors see as saved.
      await flushLiveDocument(document.id)
      // Under the document row lock: a submit that locks the document cannot land in between.
      const snapshot = await transaction(async (client) => {
        const current = (await client.query('SELECT locked FROM documents WHERE id=$1 FOR UPDATE', [document.id])).rows[0]
        if (!current) throw httpError(404, 'Document not found.')
        if (current.locked) throw httpError(409, 'This report is locked: it has been submitted for review.')
        const taken = await createSnapshot(document.id, 'template_change', req.user.id, { client })
        await client.query('UPDATE documents SET template_id=$2, updated_at=NOW() WHERE id=$1', [document.id, template.id])
        if (document.kind === ASSIGNMENT_REPORT.kind) {
          await client.query(
            'UPDATE generated_documents SET template_id=$2, template_version=$3, last_updated_by=$4, updated_at=NOW() WHERE id=$1',
            [document.entity_id, template.id, template.version, req.user.id],
          )
        }
        return taken
      })
      const sections = Array.isArray(template.sections) ? template.sections : []
      res.json({
        snapshotId: snapshot.id,
        templateSections: sections.map(({ key, title }) => ({ key: key ?? null, title: title ?? '' })),
      })
    }),
  )

  // Word or PDF of the document as stored, after the edits the collab service holds are stored
  // (a locked document is already stored as submitted). Anyone who may read it may export it.
  app.get(
    '/api/documents/:id/export',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const format = String(req.query.format ?? '')
      if (!EXPORT_TYPES[format] || !exportReport) throw httpError(400, 'Export as docx or pdf.')
      const { document } = await requireDocument(req.user, req.params.id)
      if (!document.locked) await flushLiveDocument(document.id)
      const state = (await query('SELECT html FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      const html = await inlineLiveDocumentImages(document.id, sanitizeTaskReportHtml(state?.html ?? ''))
      const heading = await exportHeading(document)
      const { title } = heading
      // Every contributor is credited in the exported document control, not only the owner.
      const metadata = withContributors(heading.metadata, await documentContributors(document.id))
      const buffer = await exportReport(format, { title, metadata, sections: reportSectionsOfHtml(html) })
      res.set({
        'Content-Type': EXPORT_TYPES[format],
        'Content-Disposition': `attachment; filename="${exportFileName(title, format)}"`,
        'Cache-Control': 'no-store',
      })
      res.send(buffer)
    }),
  )

  app.get(
    '/api/documents/:id/snapshots',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id)
      const { rows } = await query(
        `SELECT s.id, s.number, s.reason, s.created_by, u.name AS created_by_name, s.created_at
           FROM document_snapshots s LEFT JOIN users u ON u.id=s.created_by
          WHERE s.document_id=$1 ORDER BY s.number DESC`,
        [document.id],
      )
      res.json(
        rows.map((row) => ({
          id: row.id,
          number: row.number,
          reason: row.reason,
          createdBy: row.created_by,
          createdByName: row.created_by_name ?? null,
          createdAt: row.created_at,
        })),
      )
    }),
  )

  app.get(
    '/api/documents/:id/snapshots/:snapshotId',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id)
      const snapshot = (
        await query('SELECT content_json, html FROM document_snapshots WHERE id=$1 AND document_id=$2', [req.params.snapshotId, document.id])
      ).rows[0]
      if (!snapshot) throw httpError(404, 'Snapshot not found.')
      // Sanitised on the way out: a migrated report's first version holds its original stored HTML.
      res.json({ contentJson: snapshot.content_json, html: sanitizeStoredReportHtml(snapshot.html) })
    }),
  )

  app.post(
    '/api/documents/:id/snapshots',
    authenticate,
    uuidParams,
    validate(manualSnapshotSchema),
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id, 'edit')
      await flushLiveDocument(document.id)
      const snapshot = await createSnapshot(document.id, 'manual', req.user.id)
      res.status(201).json({ id: snapshot.id, number: snapshot.number })
    }),
  )

  app.post(
    '/api/documents/:id/snapshots/:snapshotId/restore',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id, 'owner')
      const source = (
        await query('SELECT content_json, template_id FROM document_snapshots WHERE id=$1 AND document_id=$2', [req.params.snapshotId, document.id])
      ).rows[0]
      if (!source) throw httpError(404, 'Snapshot not found.')
      // The copy taken before restoring is what "undo the restore" goes back to.
      await flushLiveDocument(document.id)
      // Under the document row lock, as for a template change: a submit cannot land in between.
      // The version's template comes back with its content (undoing a template change included).
      await transaction(async (client) => {
        const current = (await client.query('SELECT locked FROM documents WHERE id=$1 FOR UPDATE', [document.id])).rows[0]
        if (!current) throw httpError(404, 'Document not found.')
        if (current.locked) throw httpError(409, 'This report is locked: it has been submitted for review.')
        await createSnapshot(document.id, 'restore', req.user.id, { client })
        await client.query('UPDATE documents SET template_id=$2, updated_at=NOW() WHERE id=$1', [document.id, source.template_id])
        if (document.kind === ASSIGNMENT_REPORT.kind && source.template_id) {
          await client.query(
            `UPDATE generated_documents d SET template_id=t.id, template_version=t.version, last_updated_by=$3, updated_at=NOW()
               FROM document_templates t WHERE d.id=$1 AND t.id=$2`,
            [document.entity_id, source.template_id, req.user.id],
          )
        }
      })
      res.json({ contentJson: source.content_json, templateId: source.template_id })
    }),
  )

  app.post(
    '/api/documents/:id/assets',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id, 'edit')
      const mimeType = String(req.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const bytes = req.body
      if (!IMAGE_SIGNATURES[mimeType] || !Buffer.isBuffer(bytes)) throw httpError(415, 'Upload a PNG, JPEG, GIF or WebP image.')
      if (!bytes.length) throw httpError(400, 'The image is empty.')
      if (bytes.length > ASSET_MAX_BYTES) throw httpError(413, 'Images must be 25 MB or smaller.')
      if (!IMAGE_SIGNATURES[mimeType](bytes)) throw httpError(415, 'The file is not the image type it claims to be.')
      const sha256 = await writeAssetFile(document.id, bytes)
      const asset = await transaction(async (client) => {
        // Same bytes, same asset row: serialise uploads of one image to one document.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`document-asset:${document.id}:${sha256}`])
        const existing = (await client.query('SELECT id FROM document_assets WHERE document_id=$1 AND sha256=$2 ORDER BY created_at LIMIT 1', [document.id, sha256]))
          .rows[0]
        if (existing) return { ...existing, created: false }
        const inserted = await client.query(
          `INSERT INTO document_assets(document_id, storage_key, mime_type, bytes, sha256, created_by)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [document.id, `documents/${document.id}/${sha256}`, mimeType, bytes.length, sha256, req.user.id],
        )
        return { ...inserted.rows[0], created: true }
      })
      res.status(asset.created ? 201 : 200).json({ id: asset.id, url: assetUrl(document.id, asset.id) })
    }),
  )

  // Who prepared the document and what each did (document control "Prepared by").
  app.get(
    '/api/documents/:id/contributors',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id)
      res.json({ contributors: await documentContributors(document.id) })
    }),
  )

  app.get(
    '/api/documents/:id/assets/:assetId',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id)
      await sendAsset(res, document.id, req.params.assetId)
    }),
  )

  app.post(
    '/api/documents/:id/submit-snapshot',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { document } = await requireDocument(req.user, req.params.id, 'owner')
      // The reviewer must see exactly what was submitted, including edits not yet stored.
      await flushLiveDocument(document.id)
      const snapshot = await createSnapshot(document.id, 'submit', req.user.id)
      res.status(201).json({ snapshotId: snapshot.id, html: snapshot.html })
    }),
  )
}
