import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {mailStatus, sendMail} from './mailer.js'
import {TRIAGE_ROLES} from './research-requests-routes.js'

// Feedback from the public (sent with the sign-in page's "Talk to us" form) is handled in the
// Research Workspace's Feedback inbox: New -> Assigned -> Responded -> Closed.
// A Deputy Director, the Director or a System Admin sees all feedback and assigns it to an
// officer; the officer sees what is assigned to them, adds notes, replies and closes it.
// The reply is emailed to the sender when email is set up; otherwise it is recorded for a manual reply.

// Managers, and staff who hold the "Handles public feedback" responsibility, run the inbox.
const isManager = async (user) => TRIAGE_ROLES.includes(user.role)
  || Boolean((await query('SELECT handles_public_feedback FROM users WHERE id=$1', [user.id])).rows[0]?.handles_public_feedback)
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const idOf = (req) => z.string().uuid().parse(req.params.id)

const SELECT_FEEDBACK = `SELECT s.id,s.reference,s.kind,s.anonymous,s.title,s.description,s.organisation,s.submitter_name,s.email,s.phone,
    s.status,s.decision_note,s.created_at,s.assigned_to,s.assigned_at,s.response_text,s.responded_at,s.reply_delivery,s.closed_at,
    assignee.name assigned_to_name,responder.name responded_by_name,
    (SELECT COUNT(*) FROM public_submission_events e WHERE e.submission_id=s.id AND e.action='Note')::int note_count
  FROM public_research_submissions s
  LEFT JOIN users assignee ON assignee.id=s.assigned_to
  LEFT JOIN users responder ON responder.id=s.responded_by`

/** Loads one feedback item the user may handle (manager, or the officer it is assigned to). */
const loadFeedback = async (client, user, id, {lock = false} = {}) => {
  const row = (await client.query(`SELECT * FROM public_research_submissions WHERE id=$1 AND kind='Feedback'${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0]
  if (!row) throw fail(404, 'Feedback not found.')
  if (!(await isManager(user)) && row.assigned_to !== user.id) throw fail(403, 'Only managers and the officer it is assigned to can open this feedback.')
  return row
}

const addEvent = (client, submissionId, userId, action, body = '') =>
  client.query('INSERT INTO public_submission_events(submission_id,user_id,action,body) VALUES($1,$2,$3,$4)', [submissionId, userId, action, body])

const notify = (client, userId, title, body, submissionId, key) =>
  client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key)
    VALUES($1,$2,$3,'public_feedback',$4,'Normal','Public Feedback','Feedback',$5)
    ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`, [userId, title, body, submissionId, key])

const handle = (work) => async (req, res, next) => {
  try {
    res.json(await work(req))
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({error: error.issues[0]?.message || 'Check the details and try again.'})
    if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
    next(error)
  }
}

export function registerPublicFeedbackRoutes(app, {validate}) {
  // The inbox: managers see all feedback, an officer sees what is assigned to them.
  app.get('/api/public-feedback', authenticate, handle(async (req) => {
    const manager = await isManager(req.user)
    const rows = (await query(`${SELECT_FEEDBACK} WHERE s.kind='Feedback' AND ($1::boolean OR s.assigned_to=$2)
      ORDER BY CASE s.status WHEN 'New' THEN 0 WHEN 'Assigned' THEN 1 WHEN 'Responded' THEN 2 ELSE 3 END, s.created_at DESC LIMIT 500`,
    [manager, req.user.id])).rows
    return {canManage: manager, emailReady: Boolean(mailStatus().ready), rows}
  }))

  app.get('/api/public-feedback/:id', authenticate, handle(async (req) => {
    const id = idOf(req)
    await loadFeedback({query}, req.user, id)
    const row = (await query(`${SELECT_FEEDBACK} WHERE s.id=$1`, [id])).rows[0]
    const events = (await query(`SELECT e.id,e.action,e.body,e.created_at,u.name user_name FROM public_submission_events e
      LEFT JOIN users u ON u.id=e.user_id WHERE e.submission_id=$1 ORDER BY e.created_at`, [id])).rows
    return {...row, events}
  }))

  // Officers a manager can assign feedback to.
  app.get('/api/public-feedback-assignees', authenticate, handle(async (req) => {
    if (!(await isManager(req.user))) throw fail(403, 'Only managers and staff who handle public feedback assign it.')
    return (await query("SELECT id,name,role FROM users WHERE active=TRUE AND role<>'System Admin' ORDER BY name")).rows
  }))

  app.post('/api/public-feedback/:id/assign', authenticate,
    validate(z.object({userId: z.string().uuid('Choose who will handle it.'), note: z.string().trim().max(2000).default('')})),
    handle(async (req) => {
      if (!(await isManager(req.user))) throw fail(403, 'Only managers and staff who handle public feedback assign it.')
      const id = idOf(req)
      const {userId, note} = req.validated
      return transaction(async (client) => {
        const row = await loadFeedback(client, req.user, id, {lock: true})
        if (row.status === 'Closed') throw fail(409, 'This feedback is closed. Reopen it first.')
        const officer = (await client.query('SELECT id,name FROM users WHERE id=$1 AND active=TRUE', [userId])).rows[0]
        if (!officer) throw fail(400, 'Choose an active member of staff.')
        const status = row.status === 'Responded' ? 'Responded' : 'Assigned'
        await client.query("UPDATE public_research_submissions SET assigned_to=$1,assigned_at=NOW(),status=$2 WHERE id=$3", [userId, status, id])
        await addEvent(client, id, req.user.id, 'Assigned', note ? `To ${officer.name}. ${note}` : `To ${officer.name}.`)
        await notify(client, userId, 'Feedback assigned to you', `${row.reference}: “${row.title}” from ${row.organisation}.${note ? ` ${note}` : ''}`, id, `public-feedback:${id}:assigned:${Date.now()}`)
        await audit(client, req.user.id, 'PUBLIC_FEEDBACK_ASSIGNED', 'public_research_submission', id, {reference: row.reference, assignedTo: userId})
        return {ok: true, status}
      })
    }))

  app.post('/api/public-feedback/:id/note', authenticate,
    validate(z.object({body: z.string().trim().min(2, 'Write the note first.').max(4000)})),
    handle(async (req) => {
      const id = idOf(req)
      return transaction(async (client) => {
        await loadFeedback(client, req.user, id, {lock: true})
        await addEvent(client, id, req.user.id, 'Note', req.validated.body)
        return {ok: true}
      })
    }))

  // Records the reply; emails it to the sender when email is set up and the officer asks for it.
  app.post('/api/public-feedback/:id/respond', authenticate,
    validate(z.object({reply: z.string().trim().min(10, 'Write a reply of at least 10 characters.').max(6000), sendEmail: z.boolean().default(true)})),
    handle(async (req) => {
      const id = idOf(req)
      const {reply, sendEmail} = req.validated
      const row = await loadFeedback({query}, req.user, id)
      if (row.status === 'Closed') throw fail(409, 'This feedback is closed. Reopen it first.')
      if (row.anonymous) throw fail(409, 'This feedback was sent anonymously, so there is no one to reply to. Add a note and close it.')
      let delivery = 'Manual'
      let warning = ''
      if (sendEmail && mailStatus().ready) {
        try {
          await sendMail({
            to: row.email,
            subject: `Re: ${row.title} (${row.reference})`,
            text: `Dear ${row.submitter_name},\n\nThank you for your feedback to the Public Service Commission Research Department (reference ${row.reference}).\n\n${reply}\n\nResearch Department\nPublic Service Commission`,
          })
          delivery = 'Emailed'
        } catch {
          warning = 'The email could not be sent. The reply is recorded; send it to the sender yourself.'
        }
      } else if (sendEmail) {
        warning = 'Email is not set up, so the reply is recorded for you to send yourself.'
      }
      await transaction(async (client) => {
        await loadFeedback(client, req.user, id, {lock: true})
        await client.query(`UPDATE public_research_submissions SET status='Responded',response_text=$1,responded_by=$2,responded_at=NOW(),reply_delivery=$3,
          assigned_to=COALESCE(assigned_to,$2),assigned_at=COALESCE(assigned_at,NOW()) WHERE id=$4`, [reply, req.user.id, delivery, id])
        await addEvent(client, id, req.user.id, 'Responded', `${delivery === 'Emailed' ? `Emailed to ${row.email}` : 'Recorded for a manual reply'}:\n${reply}`)
        await audit(client, req.user.id, 'PUBLIC_FEEDBACK_RESPONDED', 'public_research_submission', id, {reference: row.reference, delivery})
      })
      return {ok: true, delivery, warning}
    }))

  app.post('/api/public-feedback/:id/close', authenticate,
    validate(z.object({note: z.string().trim().max(2000).default('')})),
    handle(async (req) => {
      const id = idOf(req)
      return transaction(async (client) => {
        const row = await loadFeedback(client, req.user, id, {lock: true})
        if (row.status === 'Closed') throw fail(409, 'This feedback is already closed.')
        await client.query("UPDATE public_research_submissions SET status='Closed',closed_at=NOW(),decided_by=$1,decided_at=NOW(),decision_note=$2 WHERE id=$3", [req.user.id, req.validated.note, id])
        await addEvent(client, id, req.user.id, 'Closed', req.validated.note)
        await audit(client, req.user.id, 'PUBLIC_FEEDBACK_CLOSED', 'public_research_submission', id, {reference: row.reference})
        return {ok: true}
      })
    }))

  app.post('/api/public-feedback/:id/reopen', authenticate, handle(async (req) => {
    if (!(await isManager(req.user))) throw fail(403, 'Only managers and staff who handle public feedback reopen it.')
    const id = idOf(req)
    return transaction(async (client) => {
      const row = await loadFeedback(client, req.user, id, {lock: true})
      if (!['Closed', 'Acknowledged'].includes(row.status)) throw fail(409, 'Only closed feedback can be reopened.')
      const status = row.responded_at ? 'Responded' : row.assigned_to ? 'Assigned' : 'New'
      await client.query('UPDATE public_research_submissions SET status=$1,closed_at=NULL WHERE id=$2', [status, id])
      await addEvent(client, id, req.user.id, 'Reopened')
      await audit(client, req.user.id, 'PUBLIC_FEEDBACK_REOPENED', 'public_research_submission', id, {reference: row.reference})
      return {ok: true, status}
    })
  }))
}
