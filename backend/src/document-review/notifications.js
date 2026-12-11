// Notifications for the document review workflow. Every document notification is written
// here, so the wording, the target screen and the "don't notify yourself" rule live in one place.

export const DOCUMENT_REVIEW_DAYS = 7
export const DOCUMENT_REVIEW_DUE_SOON_DAYS = 2

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

/** "16 Dec 2026" from a Postgres DATE (Date at local midnight) or an ISO date string. */
export function formatReviewDay(value) {
  if (!value) return ''
  if (value instanceof Date) return `${value.getDate()} ${MONTHS[value.getMonth()]} ${value.getFullYear()}`
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return ''
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`
}

const quoted = title => `“${String(title || 'Untitled document').trim()}”`
const who = name => String(name || '').trim() || 'A colleague'
const clip = (text, max = 600) => {
  const value = String(text || '').trim().replace(/\s+/g, ' ')
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}
const dueLine = day => day ? ` Due ${formatReviewDay(day)}.` : ''

/**
 * Title, body and button text for each workflow event. Titles match the categories in
 * app2_notification_category(): review titles land in Reviews, action titles in Need action,
 * and "review due soon" / "review overdue" in Reminders.
 */
export const DOCUMENT_EVENTS = {
  submitted: ({ title, actorName, dueDate }) => ({
    title: 'Document awaiting review',
    body: `${who(actorName)} submitted ${quoted(title)} for your review.${dueLine(dueDate)}`,
    action: 'Open document review',
  }),
  resubmitted: ({ title, actorName, dueDate }) => ({
    title: 'Document awaiting review',
    body: `${who(actorName)} resubmitted ${quoted(title)} after making the changes you asked for.${dueLine(dueDate)}`,
    action: 'Open document review',
  }),
  assigned: ({ title, actorName, dueDate }) => ({
    title: 'Document review assigned',
    body: `${who(actorName)} asked you to review ${quoted(title)}.${dueLine(dueDate)}`,
    action: 'Open document review',
  }),
  reassigned: ({ title, actorName, reviewerName }) => ({
    title: 'Document review reassigned',
    body: `${who(actorName)} moved the review of ${quoted(title)} to ${who(reviewerName)}. You no longer need to review it.`,
    action: 'Open document',
  }),
  changesRequested: ({ title, actorName, comments }) => ({
    title: 'Document returned for correction',
    body: `${who(actorName)} sent ${quoted(title)} back for changes: ${clip(comments)} Make the changes, then submit it again.`,
    action: 'Open document',
  }),
  rejected: ({ title, actorName, comments }) => ({
    title: 'Document rejected',
    body: `${who(actorName)} rejected ${quoted(title)}: ${clip(comments)} It will not be published.`,
    action: 'Open document',
  }),
  approved: ({ title, actorName }) => ({
    title: 'Document approved',
    body: `${who(actorName)} approved ${quoted(title)}. It is now published in the Document Repository.`,
    action: 'Open document',
  }),
  archived: ({ title, actorName }) => ({
    title: 'Document archived',
    body: `${who(actorName)} archived ${quoted(title)}. It no longer appears in searches or Felix answers.`,
    action: 'Open document',
  }),
  restored: ({ title, actorName }) => ({
    title: 'Document restored',
    body: `${who(actorName)} restored ${quoted(title)} from the archive.`,
    action: 'Open document',
  }),
  dueSoon: ({ title, dueDate }) => ({
    title: 'Document review due soon',
    body: `Your review of ${quoted(title)} is due ${formatReviewDay(dueDate)}.`,
    action: 'Open document review',
  }),
  overdue: ({ title, dueDate }) => ({
    title: 'Document review overdue',
    body: `Your review of ${quoted(title)} was due ${formatReviewDay(dueDate)}. Record a decision or ask a manager to reassign it.`,
    action: 'Open document review',
  }),
}

export function documentNotice(event, details) {
  const build = DOCUMENT_EVENTS[event]
  if (!build) throw new Error(`Unknown document notification event: ${event}`)
  return build(details)
}

/**
 * Write one document notification. Skips the person who caused the event, so nobody is told
 * about their own action. Runs inside the caller's transaction.
 */
export async function notifyDocument(client, { userId, actorId, event, item, actorName, ...details }) {
  if (!userId || userId === actorId) return null
  const notice = documentNotice(event, { title: item.title, actorName, ...details })
  const result = await client.query(
    `INSERT INTO notifications(user_id,title,body,entity_type,entity_id,action,target_workspace)
     VALUES($1,$2,$3,'knowledge',$4,$5,'Document Repository') RETURNING id`,
    [userId, notice.title, notice.body, String(item.id), notice.action],
  )
  return result.rows[0]?.id || null
}

/** Close a person's open notifications about one document once they no longer need to act. */
export async function closeDocumentNotifications(client, { userId, knowledgeId, categories, reason }) {
  if (!userId) return
  await client.query(
    `UPDATE notifications SET read_at=COALESCE(read_at,NOW()),archived_at=COALESCE(archived_at,NOW()),
       closed_at=NOW(),close_reason=$4
     WHERE user_id=$1 AND entity_type IN('knowledge','document') AND entity_id=$2::text
       AND closed_at IS NULL AND COALESCE(notification_category,'Information')=ANY($3::text[])`,
    [userId, String(knowledgeId), categories, reason],
  )
}

/**
 * Due-soon and overdue reminders for the reviews a person holds. One reminder per review,
 * due date and stage, thanks to the event_key unique index.
 */
export async function syncDocumentReviewReminders(client, userId) {
  const due = await client.query(
    `SELECT k.id,k.title,k.review_due_date,
            CASE WHEN k.review_due_date<(NOW() AT TIME ZONE 'Africa/Nairobi')::date THEN 'overdue' ELSE 'soon' END stage
       FROM knowledge_items k
      WHERE k.reviewer_id=$1 AND k.status='Pending Approval' AND k.review_due_date IS NOT NULL
        AND COALESCE(k.is_archived,FALSE)=FALSE
        AND k.review_due_date<=(NOW() AT TIME ZONE 'Africa/Nairobi')::date+$2::int`,
    [userId, DOCUMENT_REVIEW_DUE_SOON_DAYS],
  )
  for (const row of due.rows) {
    const event = row.stage === 'overdue' ? 'overdue' : 'dueSoon'
    const notice = documentNotice(event, { title: row.title, dueDate: row.review_due_date })
    const day = formatReviewDay(row.review_due_date).replaceAll(' ', '-')
    await client.query(
      `INSERT INTO notifications(user_id,title,body,entity_type,entity_id,action,target_workspace,event_key,reminder_kind)
       VALUES($1,$2,$3,'knowledge',$4,$5,'Document Repository',$6,$7)
       ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,
      [userId, notice.title, notice.body, String(row.id), notice.action,
        `document-review-due:${row.id}:${day}:${row.stage}`,
        row.stage === 'overdue' ? 'document_review_overdue' : 'document_review_due_soon'],
    )
  }
  // A reminder for a review that is finished, moved or rescheduled is no longer useful.
  await client.query(
    `UPDATE notifications n SET read_at=COALESCE(n.read_at,NOW()),archived_at=COALESCE(n.archived_at,NOW()),
       closed_at=NOW(),close_reason='Review no longer due'
     WHERE n.user_id=$1 AND n.closed_at IS NULL AND n.event_key LIKE 'document-review-due:%'
       AND NOT EXISTS(SELECT 1 FROM knowledge_items k WHERE k.id::text=n.entity_id AND k.reviewer_id=$1
         AND k.status='Pending Approval' AND k.review_due_date IS NOT NULL
         AND n.event_key LIKE 'document-review-due:'||k.id||':%')`,
    [userId],
  )
  return due.rows.length
}
