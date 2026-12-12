// The document review workflow. Every route that submits, decides, archives or restores a
// repository document goes through these functions, so the same state rules, review
// history and notifications apply whichever route a client calls.
//
//   Draft ──submit──▶ Pending Approval ──approve──▶ Published
//   Changes Requested ─┘        │  ├──request changes──▶ Changes Requested
//                               │  └──reject──▶ Rejected (final)
//   any state ──archive──▶ Archived ──restore──▶ Draft

import {
  notifyDocument,
  closeDocumentNotifications,
} from './notifications.js'

export class DocumentReviewError extends Error {
  constructor(message, statusCode = 409) {
    super(message)
    this.statusCode = statusCode
  }
}
const fail = (message, statusCode) => { throw new DocumentReviewError(message, statusCode) }

export const SUBMITTABLE_STATUSES = ['Draft', 'Changes Requested']
export const REVIEW_DECISIONS = ['approve', 'changes', 'reject']

const decisionStatus = { approve: 'Published', changes: 'Changes Requested', reject: 'Rejected' }
const decisionHistory = { approve: 'APPROVED', changes: 'CHANGES_REQUESTED', reject: 'REJECTED' }
const decisionAudit = { approve: 'KNOWLEDGE_PUBLISHED', changes: 'KNOWLEDGE_CHANGES_REQUESTED', reject: 'KNOWLEDGE_REJECTED' }
const decisionEvent = { approve: 'approved', changes: 'changesRequested', reject: 'rejected' }

/**
 * Read the decision from a request body. New clients send `decision`. Older clients send
 * `approved: false`, which always meant "return to the owner for correction", so it maps to
 * a request for changes, not a final rejection.
 */
export function decisionFromBody(body = {}) {
  if (REVIEW_DECISIONS.includes(body.decision)) return body.decision
  if (body.approved === true) return 'approve'
  if (body.approved === false) return 'changes'
  return null
}

/** Why a document in this state cannot be submitted, or null when it can. */
export function submitBlockedReason(status) {
  if (SUBMITTABLE_STATUSES.includes(status)) return null
  if (status === 'Pending Approval') return 'This document is already waiting for review.'
  if (status === 'Published') return 'This document is already published. Start an improvement to change it.'
  if (status === 'Rejected') return 'This document was rejected and cannot be resubmitted. Upload it as a new document instead.'
  if (status === 'Archived') return 'Restore this document from the archive before submitting it.'
  return 'This document cannot be submitted in its current state.'
}

/** A review due date from the client, if it is a real date from today onwards. */
export function validReviewDueDate(value, today = new Date()) {
  if (!value) return null
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (day.toISOString().slice(0, 10) !== value) return null
  const todayKey = new Date(today.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10) // Nairobi, UTC+3
  return value >= todayKey ? value : null
}

const nameOf = async (client, userId) =>
  (await client.query('SELECT name FROM users WHERE id=$1', [userId])).rows[0]?.name || ''

const lockItem = async (client, knowledgeId) =>
  (await client.query('SELECT * FROM knowledge_items WHERE id=$1 FOR UPDATE', [knowledgeId])).rows[0]

export async function submitDocumentForReview(client, { user, knowledgeId, canManage, reviewDueDate, audit }) {
  const item = await lockItem(client, knowledgeId)
  if (!item || (item.created_by !== user.id && !canManage)) fail('Document not found or you cannot submit it.', 404)
  const blocked = submitBlockedReason(item.status)
  if (blocked) fail(blocked, 409)
  if (!item.reviewer_id) fail('Assign a reviewer before submitting this document.', 409)
  if (item.reviewer_id === item.created_by) fail('The document owner cannot review their own upload.', 409)
  const resubmission = item.status === 'Changes Requested'
  const updated = (await client.query(
    `UPDATE knowledge_items SET status='Pending Approval',approved_by=NULL,approved_at=NULL,rejection_reason=NULL,
       review_due_date=COALESCE($2::date,(NOW() AT TIME ZONE 'Africa/Nairobi')::date+7),
       review_submitted_at=NOW(),updated_at=NOW()
     WHERE id=$1 RETURNING *`,
    [item.id, validReviewDueDate(reviewDueDate)],
  )).rows[0]
  await client.query(
    `INSERT INTO document_reviews(knowledge_id,reviewer_id,actor_id,action,comments) VALUES($1,$2,$3,$4,$5)`,
    [item.id, item.reviewer_id, user.id, resubmission ? 'RESUBMITTED' : 'SUBMITTED',
      resubmission ? 'Resubmitted after changes' : 'Submitted for review'],
  )
  // The owner has acted on "returned for correction".
  await closeDocumentNotifications(client, { userId: item.created_by, knowledgeId: item.id, categories: ['Action'], reason: 'Resubmitted for review' })
  await notifyDocument(client, {
    userId: item.reviewer_id, actorId: user.id, event: resubmission ? 'resubmitted' : 'submitted',
    item, actorName: await nameOf(client, user.id), dueDate: updated.review_due_date,
  })
  await audit(client, user.id, 'DOCUMENT_SUBMITTED', 'knowledge', item.id, { resubmission, reviewDueDate: updated.review_due_date })
  return updated
}

/**
 * Record the assigned reviewer's decision: approve (publish), changes (send back to the owner)
 * or reject (final). `onPublished` runs inside the transaction after an approval.
 */
export async function decideDocumentReview(client, { user, knowledgeId, decision, comments = '', audit, onPublished }) {
  if (!REVIEW_DECISIONS.includes(decision)) fail('Choose approve, request changes or reject.', 400)
  const note = String(comments || '').trim()
  if (decision !== 'approve' && !note) {
    fail(decision === 'reject' ? 'Explain why the document is rejected.' : 'Explain what must be corrected before sending the document back.', 400)
  }
  const item = await lockItem(client, knowledgeId)
  if (!item) fail('Document not found.', 404)
  const improvement = (await client.query(
    "SELECT status FROM document_improvement_assignments WHERE knowledge_id=$1 AND status IN('Assigned','In Progress','Submitted') ORDER BY created_at DESC LIMIT 1",
    [item.id],
  )).rows[0]
  // A submitted improvement is decided in its own workflow; an open one must finish before publishing.
  if (improvement?.status === 'Submitted' || (improvement && decision === 'approve')) {
    fail('This document has an active improvement. Review it from the assigned improvement workflow so approval publishes the submitted version.', 409)
  }
  if (item.status !== 'Pending Approval') fail('Only documents waiting for review can be decided.', 409)
  if (!item.reviewer_id || item.reviewer_id !== user.id) fail('Only the reviewer assigned to this document can record the decision.', 403)
  if (item.created_by === user.id) fail('You cannot review your own repository document.', 403)
  if (decision === 'approve' && Number(item.current_version || 0) < 1) fail('Upload a document version before publishing.', 400)

  const status = decisionStatus[decision]
  const approved = decision === 'approve'
  const row = (await client.query(
    `UPDATE knowledge_items SET status=$1,is_archived=FALSE,reviewed_by=$2,reviewed_at=NOW(),
       approved_by=$3,approved_at=$4,rejection_reason=$5,updated_at=NOW()
     WHERE id=$6 RETURNING *`,
    [status, user.id, approved ? user.id : null, approved ? new Date() : null, approved ? null : note, item.id],
  )).rows[0]
  if (approved) await client.query('UPDATE knowledge_versions SET approved_by=$1,approved_at=NOW() WHERE knowledge_id=$2 AND is_current=TRUE', [user.id, item.id])
  await client.query(
    'INSERT INTO document_reviews(knowledge_id,reviewer_id,actor_id,action,comments) VALUES($1,$2,$3,$4,$5)',
    [item.id, item.reviewer_id, user.id, decisionHistory[decision], note],
  )
  await closeDocumentNotifications(client, { userId: user.id, knowledgeId: item.id, categories: ['Review', 'Reminder'], reason: 'Review decision recorded' })
  await notifyDocument(client, {
    userId: item.created_by, actorId: user.id, event: decisionEvent[decision],
    item, actorName: await nameOf(client, user.id), comments: note,
  })
  await audit(client, user.id, decisionAudit[decision], 'knowledge', item.id, { comments: note })
  if (approved && onPublished) await onPublished(client, row)
  return row
}

/** Tell both reviewers when a review moves, keeping the due date. */
export async function notifyReviewerChange(client, { user, item, previousReviewerId, reviewerName }) {
  const actorName = await nameOf(client, user.id)
  const waiting = item.status === 'Pending Approval'
  await notifyDocument(client, {
    userId: item.reviewer_id, actorId: user.id, event: 'assigned', item, actorName,
    dueDate: waiting ? item.review_due_date : null,
  })
  if (previousReviewerId && previousReviewerId !== item.reviewer_id) {
    await closeDocumentNotifications(client, { userId: previousReviewerId, knowledgeId: item.id, categories: ['Review', 'Reminder'], reason: 'Review reassigned' })
    await notifyDocument(client, { userId: previousReviewerId, actorId: user.id, event: 'reassigned', item, actorName, reviewerName })
  }
}

export async function archiveDocument(client, { user, knowledgeId, reason = '', audit }) {
  const item = await lockItem(client, knowledgeId)
  if (!item) fail('Document not found.', 404)
  if (item.status === 'Archived') fail('This document is already archived.', 409)
  const row = (await client.query(
    "UPDATE knowledge_items SET status='Archived',is_archived=TRUE,approved_by=NULL,approved_at=NULL,updated_at=NOW() WHERE id=$1 RETURNING *",
    [item.id],
  )).rows[0]
  await client.query("UPDATE felix_document_index_jobs SET status='Failed',last_error='Document archived',updated_at=NOW() WHERE knowledge_id=$1", [item.id])
  if (item.reviewer_id) await closeDocumentNotifications(client, { userId: item.reviewer_id, knowledgeId: item.id, categories: ['Review', 'Reminder'], reason: 'Document archived' })
  await notifyDocument(client, { userId: item.created_by, actorId: user.id, event: 'archived', item, actorName: await nameOf(client, user.id) })
  await audit(client, user.id, 'DOCUMENT_ARCHIVED', 'knowledge', item.id, { reason: String(reason || '').slice(0, 1000) })
  return row
}

export async function restoreDocument(client, { user, knowledgeId, audit }) {
  const item = await lockItem(client, knowledgeId)
  if (!item) fail('Document not found.', 404)
  if (item.status !== 'Archived' && !item.is_archived) fail('Only archived documents can be restored.', 409)
  const row = (await client.query(
    "UPDATE knowledge_items SET status='Draft',is_archived=FALSE,approved_by=NULL,approved_at=NULL,updated_at=NOW() WHERE id=$1 RETURNING *",
    [item.id],
  )).rows[0]
  await notifyDocument(client, { userId: item.created_by, actorId: user.id, event: 'restored', item, actorName: await nameOf(client, user.id) })
  await audit(client, user.id, 'DOCUMENT_RESTORED', 'knowledge', item.id, {})
  return row
}

/** Move a document back to Draft before a decision (withdraw), or keep a Draft as it is. */
export async function withdrawDocument(client, { user, knowledgeId, canManage, audit }) {
  const item = await lockItem(client, knowledgeId)
  if (!item || (item.created_by !== user.id && !canManage)) fail('Document not found or you cannot change it.', 404)
  if (!['Draft', 'Pending Approval', 'Changes Requested'].includes(item.status)) fail('Only drafts and documents still in review can be moved back to draft.', 409)
  const row = (await client.query("UPDATE knowledge_items SET status='Draft',updated_at=NOW() WHERE id=$1 RETURNING *", [item.id])).rows[0]
  if (item.reviewer_id && item.status === 'Pending Approval') {
    await closeDocumentNotifications(client, { userId: item.reviewer_id, knowledgeId: item.id, categories: ['Review', 'Reminder'], reason: 'Submission withdrawn' })
  }
  await audit(client, user.id, 'DOCUMENT_WITHDRAWN', 'knowledge', item.id, { previousStatus: item.status })
  return row
}

/** Send a DocumentReviewError to the client; anything else goes to the error handler. */
export function sendReviewError(error, res, next) {
  if (error instanceof DocumentReviewError) return res.status(error.statusCode).json({ error: error.message })
  return next(error)
}
