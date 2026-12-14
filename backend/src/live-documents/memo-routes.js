// Memos (docs/superpowers/specs/2026-12-09-memos-design.md): created from the Document Repository,
// written in the live editor, approved by an ordered chain of approvers, and published to the
// Repository as a PDF record on the last approval. Each workflow step locks or unlocks the live
// document (memos.status, through the memo_document_lock trigger) and takes a snapshot.
import { z } from 'zod'
import { audit } from '../audit.js'
import { authenticate } from '../auth.js'
import { query, transaction } from '../db.js'
import { storeDocument, validateDocumentUpload } from '../document-storage.js'
import { sanitizeTaskReportHtml } from '../task-report-formatting.js'
import { exportFileName, reportSectionsOfHtml } from './export.js'
import { buildPscMemoPdf } from '../task-report-pdf.js'
import { flushLiveDocument } from './store-flush.js'
import {
  MEMO,
  createSnapshot,
  documentAccess,
  findMemoDocument,
  insertMemoDocument,
  isMemoOwnerOrManager,
  loadMemo,
  memoAccess,
} from './document-service.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MEMO_MAX_APPROVERS = 5
const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED']
const RESTRICTED_CLASSIFICATIONS = ['CONFIDENTIAL', 'RESTRICTED']
const EDITABLE_STATUSES = ['Draft', 'Returned']

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const uuid = z.string().regex(UUID_PATTERN)
const approverIds = z.array(uuid).max(MEMO_MAX_APPROVERS)
const createSchema = z.object({
  subject: z.string().trim().min(3).max(300),
  to: z.string().trim().max(500).default(''),
  cc: z.string().trim().max(500).default(''),
  classification: z.enum(CLASSIFICATIONS).default('INTERNAL'),
  approverIds: approverIds.default([]),
})
const updateSchema = z
  .object({
    subject: z.string().trim().min(3).max(300).optional(),
    to: z.string().trim().max(500).optional(),
    cc: z.string().trim().max(500).optional(),
    classification: z.enum(CLASSIFICATIONS).optional(),
    approverIds: approverIds.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), { message: 'Nothing to change.' })
const approveSchema = z.object({ note: z.string().trim().max(2000).default('') })
const returnSchema = z.object({ note: z.string().trim().min(3, 'Say what needs to change.').max(2000) })

const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {})
  if (!result.success) return res.status(400).json({ error: 'Please correct the submitted information.', details: result.error.flatten() })
  req.validated = result.data
  next()
}
const uuidParams = (req, res, next) =>
  Object.values(req.params).every((value) => UUID_PATTERN.test(value)) ? next() : res.status(404).json({ error: 'Not found.' })
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next)
  } catch (error) {
    if (res.headersSent) return res.destroy()
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message })
    next(error)
  }
}

const runner = (client) => (client ? (sql, params) => client.query(sql, params) : query)

const loadApprovers = async (memoId, run = query) =>
  (
    await run(
      `SELECT a.position, a.approver_id, u.name, u.role
         FROM memo_approvers a JOIN users u ON u.id=a.approver_id
        WHERE a.memo_id=$1 ORDER BY a.position`,
      [memoId],
    )
  ).rows

/** The approver whose turn it is, or null when the memo is not in review. */
const currentApproverId = async (memo, run = query) => {
  if (memo.status !== 'In Review' || !memo.current_step) return null
  const row = (await run('SELECT approver_id FROM memo_approvers WHERE memo_id=$1 AND position=$2', [memo.id, memo.current_step])).rows[0]
  return row?.approver_id ?? null
}

const stepState = (memo, position) => {
  if (memo.status === 'Approved') return 'approved'
  if (memo.status !== 'In Review') return 'waiting'
  if (position < memo.current_step) return 'approved'
  return position === memo.current_step ? 'current' : 'waiting'
}

/** The memo as the client sees it, with what `user` may do. */
const memoView = async (user, memo) => {
  const [approvers, author, history, document] = await Promise.all([
    loadApprovers(memo.id),
    query('SELECT id, name, role, division FROM users WHERE id=$1', [memo.author_id]).then((result) => result.rows[0]),
    query(
      `SELECT a.id, a.action, a.step, a.note, a.created_at, u.name AS actor_name
         FROM memo_actions a JOIN users u ON u.id=a.actor_id WHERE a.memo_id=$1 ORDER BY a.id`,
      [memo.id],
    ).then((result) => result.rows),
    findMemoDocument(memo.id),
  ])
  const owner = await isMemoOwnerOrManager(user, memo)
  const current = approvers.find((approver) => memo.status === 'In Review' && approver.position === memo.current_step)
  return {
    id: memo.id,
    reference: memo.reference,
    subject: memo.subject,
    to: memo.to_line,
    cc: memo.cc_line,
    classification: memo.classification,
    status: memo.status,
    currentStep: memo.current_step,
    author: author ? { id: author.id, name: author.name, role: author.role, division: author.division } : null,
    approvers: approvers.map((approver) => ({
      position: approver.position,
      id: approver.approver_id,
      name: approver.name,
      role: approver.role,
      state: stepState(memo, approver.position),
    })),
    history: history.map((row) => ({
      id: String(row.id),
      action: row.action,
      step: row.step,
      note: row.note,
      actorName: row.actor_name,
      createdAt: row.created_at,
    })),
    documentId: document?.id ?? null,
    repositoryDocumentId: memo.repository_document_id,
    createdAt: memo.created_at,
    submittedAt: memo.submitted_at,
    approvedAt: memo.approved_at,
    permissions: {
      edit: owner && EDITABLE_STATUSES.includes(memo.status),
      submit: owner && EDITABLE_STATUSES.includes(memo.status),
      withdraw: owner && memo.status === 'In Review',
      decide: Boolean(current && current.approver_id === user.id),
    },
  }
}

/** The memo and the user's access to it; 404 / 403 otherwise. */
const requireMemo = async (user, id) => {
  const memo = await loadMemo(id)
  if (!memo) throw httpError(404, 'Memo not found.')
  const access = await memoAccess(user, memo)
  if (access === 'none') throw httpError(403, 'You cannot open this memo.')
  return { memo, access }
}

/** Checks a chain: active users, no repeats, not the author. */
const checkApprovers = async (run, authorId, ids) => {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))]
  if (unique.length !== ids.length) throw httpError(422, 'Each approver can appear only once.')
  if (unique.includes(String(authorId).toLowerCase())) throw httpError(422, 'The author cannot approve their own memo.')
  if (!unique.length) return unique
  const active = (await run('SELECT id FROM users WHERE id = ANY($1::uuid[]) AND active=TRUE', [unique])).rows
  if (active.length !== unique.length) throw httpError(422, 'Choose active users as approvers.')
  return unique
}

const writeApprovers = async (client, memoId, ids) => {
  await client.query('DELETE FROM memo_approvers WHERE memo_id=$1', [memoId])
  for (const [index, approverId] of ids.entries()) {
    await client.query('INSERT INTO memo_approvers(memo_id, position, approver_id) VALUES ($1, $2, $3)', [memoId, index + 1, approverId])
  }
}

const nextReference = async (client) => {
  const year = new Date().getFullYear()
  const number = (
    await client.query(
      `INSERT INTO memo_reference_sequences(year, last_number) VALUES ($1, 1)
       ON CONFLICT (year) DO UPDATE SET last_number=memo_reference_sequences.last_number+1
       RETURNING last_number`,
      [year],
    )
  ).rows[0].last_number
  return `MEMO/${year}/${String(number).padStart(3, '0')}`
}

const recordAction = (client, memoId, actorId, action, step = null, note = '') =>
  client.query('INSERT INTO memo_actions(memo_id, actor_id, action, step, note) VALUES ($1, $2, $3, $4, $5)', [memoId, actorId, action, step, note])

const notify = (client, userId, title, body, memoId) =>
  client.query(
    `INSERT INTO notifications(user_id, title, body, entity_type, entity_id) VALUES ($1, $2, $3, 'memo', $4)`,
    [userId, title.slice(0, 200), body, memoId],
  )

const dateLabel = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null)

/** Title and document-control lines of a memo's export and of its published PDF. */
export async function memoExportHeading(document, run = query) {
  const memo = await loadMemo(document.entity_id, run)
  if (!memo) return null
  const approvers = await loadApprovers(memo.id, run)
  const author = (await run('SELECT name, role, division FROM users WHERE id=$1', [memo.author_id])).rows[0]
  return {
    title: `Memo: ${memo.subject}`.slice(0, 300),
    metadata: {
      Reference: memo.reference,
      To: memo.to_line || null,
      Through: approvers.map((approver) => `${approver.name} (${approver.role})`).join('; ') || null,
      From: author ? `${author.name} (${author.role})` : null,
      Cc: memo.cc_line || null,
      Subject: memo.subject,
      Date: dateLabel(memo.approved_at ?? memo.created_at),
      Classification: memo.classification,
      Status: memo.status === 'Approved' ? 'Approved' : memo.status,
    },
  }
}

/**
 * The memo in the standard PSC internal-memo layout (From / To / Through / Date / SUBJECT, body,
 * signatory, Copy to). Used for the download at any stage and for the PDF published on approval.
 */
export async function memoPdf(memo, html, run = query) {
  const approvers = await loadApprovers(memo.id, run)
  const author = (await run('SELECT name, role, division FROM users WHERE id=$1', [memo.author_id])).rows[0]
  const office = author ? [author.role, author.division].filter(Boolean).join(', ') : ''
  return Buffer.from(await buildPscMemoPdf({
    from: office || author?.name || '',
    to: memo.to_line || '',
    through: approvers.map((approver) => [approver.name, approver.role].filter(Boolean).join(', ')).join('; '),
    date: memo.approved_at ?? memo.submitted_at ?? new Date(),
    subject: memo.subject,
    reference: memo.reference,
    sections: reportSectionsOfHtml(html),
    signatoryName: author?.name || '',
    signatoryTitle: office,
    copyTo: String(memo.cc_line || '').split(/[;\n]+/).map((line) => line.trim()).filter(Boolean),
    classification: memo.classification,
  }))
}

const recordCode = (value) =>
  String(value || 'PSC').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean).map((part) => part.slice(0, 3)).join('').slice(0, 12) || 'PSC'

/**
 * Publishes the approved memo to the Repository, in the approval's transaction: a Published
 * `knowledge_items` record (document type Memo) with the prepared PDF as version 1, a record
 * number, and for Confidential and Restricted memos a named-users policy for the author and
 * the approvers. Returns the record's id and record number.
 */
const publishMemo = async (client, memo, approverId, prepared) => {
  const author = (await client.query('SELECT name, division FROM users WHERE id=$1', [memo.author_id])).rows[0]
  const categoryId = (await client.query("SELECT id FROM document_categories WHERE name='Memos' LIMIT 1")).rows[0]?.id ?? null
  const restricted = RESTRICTED_CLASSIFICATIONS.includes(memo.classification)
  const item = (
    await client.query(
      `INSERT INTO knowledge_items(
         title, description, category, category_id, tags, author, document_date, status, created_by, approved_by, approved_at,
         current_version, source_type, source_url, document_type, subject, classification, felix_enabled, reviewed_by,
         reviewed_at, reviewer_id, directorate, record_class, records_lifecycle_state, declared_at, declared_by)
       VALUES ($1, $2, 'Memos', $3, $4, $5, CURRENT_DATE, 'Published', $6, $7, NOW(),
         1, 'App2 Upload', $8, 'Memo', $9, $10, FALSE, $7,
         NOW(), $7, $11, 'Correspondence', 'Active Record', NOW(), $7)
       RETURNING *`,
      [
        `${memo.reference} — ${memo.subject}`.slice(0, 240),
        `Approved memo ${memo.reference}${memo.to_line ? ` to ${memo.to_line}` : ''}.`,
        categoryId,
        ['memo', 'approved'],
        author?.name ?? null,
        memo.author_id,
        approverId,
        `app2://memos/${memo.id}`,
        memo.subject.slice(0, 300),
        memo.classification,
        author?.division ?? null,
      ],
    )
  ).rows[0]
  // The Published trigger turns Felix indexing on; memos stay out of it, as approved minutes do.
  await client.query('UPDATE knowledge_items SET felix_enabled=FALSE WHERE id=$1', [item.id])
  await client.query(
    `INSERT INTO knowledge_versions(knowledge_id, version_number, uploader_id, original_name, stored_name, storage_path, mime_type,
       size_bytes, sha256_hash, is_current, approved_by, approved_at, notes)
     VALUES ($1, 1, $2, $3, $4, $5, 'application/pdf', $6, $7, TRUE, $2, NOW(), $8)`,
    [item.id, approverId, prepared.checked.originalName, prepared.stored.storedName, prepared.stored.storagePath,
      prepared.pdfBytes.length, prepared.checked.sha256, `Approved memo ${memo.reference}; memoId=${memo.id}`],
  )
  const year = new Date().getFullYear()
  const prefix = `PSC/${recordCode(author?.division)}/MEM`
  const sequence = (
    await client.query(
      `INSERT INTO repository_record_sequences(year, prefix, last_number) VALUES ($1, $2, 1)
       ON CONFLICT (year, prefix) DO UPDATE SET last_number=repository_record_sequences.last_number+1
       RETURNING last_number`,
      [year, prefix],
    )
  ).rows[0].last_number
  const recordNumber = `${prefix}/${year}/${String(sequence).padStart(4, '0')}`
  await client.query('UPDATE knowledge_items SET record_number=$1 WHERE id=$2', [recordNumber, item.id])
  if (restricted) {
    await client.query(
      `INSERT INTO document_access_policies(knowledge_id, reader_scope, restriction_reason, approved_by, updated_by)
       VALUES ($1, 'NAMED_USERS', $2, $3, $3)`,
      [item.id, `${memo.classification} memo: readable by its author and approvers.`, approverId],
    )
    const readers = [memo.author_id, ...(await loadApprovers(memo.id, runner(client))).map((approver) => approver.approver_id)]
    for (const userId of new Set(readers)) {
      await client.query(
        `INSERT INTO document_access_grants(knowledge_id, user_id, can_view, can_download, can_print, granted_by)
         VALUES ($1, $2, TRUE, TRUE, TRUE, $3) ON CONFLICT (knowledge_id, user_id) DO NOTHING`,
        [item.id, userId, approverId],
      )
    }
  }
  await client.query('UPDATE memos SET repository_document_id=$2 WHERE id=$1', [memo.id, item.id])
  return { id: item.id, recordNumber }
}

/**
 * Memo routes. `exportReport(format, { title, metadata, sections })` builds the PDF; `documentView`
 * and `inlineImages` are the live-document helpers of routes.js.
 */
export function registerMemoRoutes(app, { exportReport, documentView, inlineImages }) {
  app.get(
    '/api/memos',
    authenticate,
    route(async (req, res) => {
      const { rows } = await query(
        `SELECT m.*, author.name AS author_name,
                (SELECT a.approver_id FROM memo_approvers a WHERE a.memo_id=m.id AND a.position=m.current_step) AS current_approver_id
           FROM memos m JOIN users author ON author.id=m.author_id
          WHERE m.author_id=$1 OR EXISTS (SELECT 1 FROM memo_approvers a WHERE a.memo_id=m.id AND a.approver_id=$1)
          ORDER BY m.updated_at DESC
          LIMIT 200`,
        [req.user.id],
      )
      res.json(
        rows.map((row) => ({
          id: row.id,
          reference: row.reference,
          subject: row.subject,
          status: row.status,
          classification: row.classification,
          authorName: row.author_name,
          mine: row.author_id === req.user.id,
          awaitingMe: row.status === 'In Review' && row.current_approver_id === req.user.id,
          repositoryDocumentId: row.repository_document_id,
          updatedAt: row.updated_at,
        })),
      )
    }),
  )

  // Who can be chosen as an approver: every other active user (a memo may go to anyone in PSC).
  app.get(
    '/api/memos/approver-options',
    authenticate,
    route(async (req, res) => {
      const { rows } = await query(
        `SELECT id, name, role, division FROM users WHERE active=TRUE AND id<>$1
          ORDER BY CASE role WHEN 'Director' THEN 1 WHEN 'Deputy Director' THEN 2 WHEN 'Assistant Director' THEN 3 ELSE 4 END, name`,
        [req.user.id],
      )
      res.json(rows)
    }),
  )

  app.post(
    '/api/memos',
    authenticate,
    validate(createSchema),
    route(async (req, res) => {
      const body = req.validated
      const memo = await transaction(async (client) => {
        const approvers = await checkApprovers(runner(client), req.user.id, body.approverIds)
        const created = (
          await client.query(
            `INSERT INTO memos(reference, subject, to_line, cc_line, classification, author_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [await nextReference(client), body.subject, body.to, body.cc, body.classification, req.user.id],
          )
        ).rows[0]
        await writeApprovers(client, created.id, approvers)
        await insertMemoDocument(client, created, { createdBy: req.user.id })
        await recordAction(client, created.id, req.user.id, 'created')
        await audit(client, req.user.id, 'MEMO_CREATED', 'memo', created.id, { reference: created.reference })
        return created
      })
      res.status(201).json(await memoView(req.user, memo))
    }),
  )

  app.get(
    '/api/memos/:id',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      res.json(await memoView(req.user, memo))
    }),
  )

  app.patch(
    '/api/memos/:id',
    authenticate,
    uuidParams,
    validate(updateSchema),
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      if (!(await isMemoOwnerOrManager(req.user, memo))) throw httpError(403, 'Only the author or their manager can change this memo.')
      const body = req.validated
      const updated = await transaction(async (client) => {
        const current = (await client.query('SELECT * FROM memos WHERE id=$1 FOR UPDATE', [memo.id])).rows[0]
        if (!EDITABLE_STATUSES.includes(current.status)) throw httpError(409, 'This memo is in review or approved: it cannot be changed.')
        if (body.approverIds) await writeApprovers(client, memo.id, await checkApprovers(runner(client), current.author_id, body.approverIds))
        return (
          await client.query(
            `UPDATE memos SET subject=COALESCE($2, subject), to_line=COALESCE($3, to_line), cc_line=COALESCE($4, cc_line),
                    classification=COALESCE($5, classification), updated_at=NOW()
              WHERE id=$1 RETURNING *`,
            [memo.id, body.subject ?? null, body.to ?? null, body.cc ?? null, body.classification ?? null],
          )
        ).rows[0]
      })
      res.json(await memoView(req.user, updated))
    }),
  )

  app.post(
    '/api/memos/:id/document',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      const document = await findMemoDocument(memo.id)
      if (!document) throw httpError(404, 'This memo has no document.')
      res.json(await documentView(req.user, document, await documentAccess(req.user, document.id)))
    }),
  )

  app.post(
    '/api/memos/:id/submit',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      if (!(await isMemoOwnerOrManager(req.user, memo))) throw httpError(403, 'Only the author or their manager can submit this memo.')
      if (!EDITABLE_STATUSES.includes(memo.status)) throw httpError(409, 'This memo is already in review or approved.')
      const document = await findMemoDocument(memo.id)
      // The approvers must read exactly what was submitted, including edits not yet stored.
      await flushLiveDocument(document.id)
      const updated = await transaction(async (client) => {
        // The state row lock orders this with the collab server's stores: one before it is in the
        // snapshot, one after it sees the lock and is refused.
        await client.query('SELECT 1 FROM document_state WHERE document_id=$1 FOR UPDATE', [document.id])
        const current = (await client.query('SELECT * FROM memos WHERE id=$1 FOR UPDATE', [memo.id])).rows[0]
        if (!EDITABLE_STATUSES.includes(current.status)) throw httpError(409, 'This memo is already in review or approved.')
        if (!current.to_line.trim()) throw httpError(422, 'Say who the memo is to before submitting it.')
        const approvers = await loadApprovers(memo.id, runner(client))
        if (!approvers.length) throw httpError(422, 'Choose at least one approver before submitting the memo.')
        const row = (
          await client.query(
            "UPDATE memos SET status='In Review', current_step=1, submitted_at=NOW(), updated_at=NOW() WHERE id=$1 RETURNING *",
            [memo.id],
          )
        ).rows[0]
        await createSnapshot(document.id, 'submit', req.user.id, { client })
        await recordAction(client, memo.id, req.user.id, 'submitted', 1)
        await audit(client, req.user.id, 'MEMO_SUBMITTED', 'memo', memo.id, { reference: memo.reference })
        await notify(client, approvers[0].approver_id, `Memo for your approval: ${row.subject}`, `${row.reference} is waiting for your approval.`, memo.id)
        return row
      })
      res.json(await memoView(req.user, updated))
    }),
  )

  // The memo as a PSC internal-memo PDF, at any stage, for anyone who may open it.
  app.get(
    '/api/memos/:id/pdf',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      const document = await findMemoDocument(memo.id)
      if (!document) throw httpError(404, 'This memo has no text yet.')
      if (!document.locked) await flushLiveDocument(document.id)
      const state = (await query('SELECT html FROM document_state WHERE document_id=$1', [document.id])).rows[0]
      const html = inlineImages ? await inlineImages(document.id, sanitizeTaskReportHtml(state?.html ?? '')) : sanitizeTaskReportHtml(state?.html ?? '')
      const bytes = await memoPdf(memo, html)
      res.set('Content-Type', 'application/pdf')
      res.set('Content-Disposition', `attachment; filename="${exportFileName(`Memo ${memo.reference}`, 'pdf')}"`)
      res.set('Cache-Control', 'no-store')
      res.send(bytes)
    }),
  )

  app.post(
    '/api/memos/:id/approve',
    authenticate,
    uuidParams,
    validate(approveSchema),
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      if (memo.status !== 'In Review') throw httpError(409, 'This memo is not in review.')
      if ((await currentApproverId(memo)) !== req.user.id) throw httpError(403, 'It is not your turn to approve this memo.')
      const document = await findMemoDocument(memo.id)
      const approvers = await loadApprovers(memo.id)
      const last = memo.current_step >= approvers.length
      // The final PDF is built before the transaction from the locked (unchanging) document.
      let prepared = null
      if (last) {
        if (!exportReport) throw httpError(503, 'Publishing is not available.')
        const state = (await query('SELECT html FROM document_state WHERE document_id=$1', [document.id])).rows[0]
        const html = await inlineImages(document.id, sanitizeTaskReportHtml(state?.html ?? ''))
        // Published in the standard PSC memo layout, dated the day it is approved.
        const pdfBytes = await memoPdf({ ...memo, approved_at: new Date() }, html)
        const checked = validateDocumentUpload(pdfBytes, exportFileName(`Memo ${memo.reference}`, 'pdf'), 'application/pdf')
        prepared = { pdfBytes, checked, stored: await storeDocument(pdfBytes, checked.extension) }
      }
      const outcome = await transaction(async (client) => {
        const current = (await client.query('SELECT * FROM memos WHERE id=$1 FOR UPDATE', [memo.id])).rows[0]
        if (current.status !== 'In Review' || current.current_step !== memo.current_step) throw httpError(409, 'This memo changed: reload it.')
        await createSnapshot(document.id, 'approve', req.user.id, { client })
        await recordAction(client, memo.id, req.user.id, 'approved', current.current_step, req.validated.note)
        await audit(client, req.user.id, 'MEMO_APPROVED', 'memo', memo.id, { reference: memo.reference, step: current.current_step })
        if (!last) {
          const next = approvers[current.current_step]
          const row = (
            await client.query('UPDATE memos SET current_step=current_step+1, updated_at=NOW() WHERE id=$1 RETURNING *', [memo.id])
          ).rows[0]
          await notify(client, next.approver_id, `Memo for your approval: ${row.subject}`, `${row.reference} is waiting for your approval.`, memo.id)
          return { row, published: null }
        }
        const row = (
          await client.query(
            "UPDATE memos SET status='Approved', current_step=NULL, approved_at=NOW(), updated_at=NOW() WHERE id=$1 RETURNING *",
            [memo.id],
          )
        ).rows[0]
        const published = await publishMemo(client, row, req.user.id, prepared)
        await recordAction(client, memo.id, req.user.id, 'published', null, published.recordNumber)
        await audit(client, req.user.id, 'MEMO_PUBLISHED_TO_REPOSITORY', 'memo', memo.id, {
          reference: memo.reference, repositoryDocumentId: published.id, recordNumber: published.recordNumber,
        })
        await notify(client, row.author_id, `Memo approved: ${row.subject}`, `${row.reference} is approved and published to the Repository as ${published.recordNumber}.`, memo.id)
        return { row: { ...row, repository_document_id: published.id }, published }
      })
      res.json(await memoView(req.user, outcome.row))
    }),
  )

  app.post(
    '/api/memos/:id/return',
    authenticate,
    uuidParams,
    validate(returnSchema),
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      if (memo.status !== 'In Review') throw httpError(409, 'This memo is not in review.')
      if ((await currentApproverId(memo)) !== req.user.id) throw httpError(403, 'It is not your turn to review this memo.')
      const updated = await transaction(async (client) => {
        const current = (await client.query('SELECT * FROM memos WHERE id=$1 FOR UPDATE', [memo.id])).rows[0]
        if (current.status !== 'In Review' || current.current_step !== memo.current_step) throw httpError(409, 'This memo changed: reload it.')
        const row = (
          await client.query("UPDATE memos SET status='Returned', current_step=NULL, updated_at=NOW() WHERE id=$1 RETURNING *", [memo.id])
        ).rows[0]
        await recordAction(client, memo.id, req.user.id, 'returned', current.current_step, req.validated.note)
        await audit(client, req.user.id, 'MEMO_RETURNED', 'memo', memo.id, { reference: memo.reference, step: current.current_step })
        await notify(client, row.author_id, `Memo returned for changes: ${row.subject}`, req.validated.note, memo.id)
        return row
      })
      res.json(await memoView(req.user, updated))
    }),
  )

  app.post(
    '/api/memos/:id/withdraw',
    authenticate,
    uuidParams,
    route(async (req, res) => {
      const { memo } = await requireMemo(req.user, req.params.id)
      if (!(await isMemoOwnerOrManager(req.user, memo))) throw httpError(403, 'Only the author or their manager can withdraw this memo.')
      const updated = await transaction(async (client) => {
        const current = (await client.query('SELECT * FROM memos WHERE id=$1 FOR UPDATE', [memo.id])).rows[0]
        if (current.status !== 'In Review') throw httpError(409, 'Only a memo in review can be withdrawn.')
        const row = (
          await client.query("UPDATE memos SET status='Draft', current_step=NULL, updated_at=NOW() WHERE id=$1 RETURNING *", [memo.id])
        ).rows[0]
        await recordAction(client, memo.id, req.user.id, 'withdrawn', current.current_step)
        await audit(client, req.user.id, 'MEMO_WITHDRAWN', 'memo', memo.id, { reference: memo.reference })
        return row
      })
      res.json(await memoView(req.user, updated))
    }),
  )
}

