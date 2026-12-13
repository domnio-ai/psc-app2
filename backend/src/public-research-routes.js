import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {TRIAGE_ROLES} from './research-requests-routes.js'

// Research proposals and requests from the public, sent from the sign-in page without an
// account. The only route anyone can call is the submit route, protected by a per-computer and
// per-email rate limit, a hidden trap field and a minimum fill time. Staff who triage research
// requests read submissions, log a good one as a research request, or decline it.

export const publicResearchPolicy = Object.freeze({windowMs: 60 * 60 * 1000, ipLimit: 5, subjectLimit: 3})
// A person needs longer than this to fill in the form; a bot that posts at once is not stored.
const MIN_FILL_MS = 4000

const submitSchema = z.object({
  kind: z.enum(['Proposal', 'Request', 'Feedback']),
  title: z.string().trim().min(5, 'Give a title of at least 5 characters.').max(240),
  description: z.string().trim().min(20, 'Describe the research in at least 20 characters.').max(6000),
  organisation: z.string().trim().min(2, 'Name your organisation.').max(200),
  name: z.string().trim().min(2, 'Give your name.').max(160),
  email: z.string().trim().email('Give a valid email address.').max(200),
  phone: z.string().trim().max(40).regex(/^[0-9+()\-\s]*$/, 'Use digits, spaces, + or - in the phone number.').default(''),
  consent: z.literal(true, {message: 'Tick the box to agree to how your details are used.'}),
  website: z.string().max(200).optional().default(''),
  elapsedMs: z.number().int().nonnegative().default(0),
})

const nextReference = async (client, prefix, table) => {
  const year = new Date().getFullYear()
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${table}-ref-${year}`])
  const next = Number((await client.query(`SELECT COALESCE(MAX(split_part(reference,'-',3)::int),0)+1 n FROM ${table} WHERE reference LIKE $1`, [`${prefix}-${year}-%`])).rows[0].n)
  return `${prefix}-${year}-${String(next).padStart(4, '0')}`
}

export function registerPublicResearchRoutes(app, {validate, limiter}) {
  app.post('/api/public/research-submissions', validate(submitSchema), async (req, res, next) => {
    try {
      const v = req.validated
      res.set('Cache-Control', 'no-store')
      // Trap field filled, or posted faster than a person can type: look successful, store nothing.
      if (v.website || v.elapsedMs < MIN_FILL_MS) return res.status(201).json({reference: 'PRQ-RECEIVED'})
      const ip = String(req.ip || req.socket?.remoteAddress || 'unknown')
      const limit = await limiter.consumeRequest({scope: 'publicResearchRequest', ip, subject: v.email.toLowerCase(), policy: publicResearchPolicy})
      if (!limit.allowed) {
        res.set('Retry-After', String(limit.retryAfterSeconds))
        return res.status(429).json({error: 'Too many submissions from this computer or email address. Please try again later.'})
      }
      const row = await transaction(async (client) => {
        const reference = await nextReference(client, 'PRQ', 'public_research_submissions')
        const created = (await client.query(`INSERT INTO public_research_submissions(reference,kind,title,description,organisation,submitter_name,email,phone,consent)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,TRUE) RETURNING id,reference`,
        [reference, v.kind, v.title, v.description, v.organisation, v.name, v.email, v.phone])).rows[0]
        // Feedback goes straight to the public feedback handler (Settings) when one is set:
        // it is assigned to them and only they are told. Otherwise the managers are told.
        const handler = v.kind === 'Feedback'
          ? (await client.query(`SELECT u.id,u.name FROM system_settings s JOIN users u ON u.id=s.public_feedback_handler_id AND u.active=TRUE WHERE s.id=1`)).rows[0]
          : null
        if (handler) {
          await client.query("UPDATE public_research_submissions SET status='Assigned',assigned_to=$1,assigned_at=NOW() WHERE id=$2", [handler.id, created.id])
          await client.query("INSERT INTO public_submission_events(submission_id,user_id,action,body) VALUES($1,NULL,'Assigned',$2)",
            [created.id, `To ${handler.name}, who receives public feedback.`])
        }
        await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key)
          SELECT id,$4,$1,$5::text,$2,'Normal',CASE WHEN $5::text='public_feedback' THEN 'Public Feedback' ELSE 'Research Workspace' END,$6,'public-research:'||$2::text||':'||id::text
          FROM users WHERE active=TRUE AND (CASE WHEN $7::uuid IS NOT NULL THEN id=$7::uuid ELSE role=ANY($3::text[]) END)
          ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,
        [`${reference}: ${v.organisation} sent ${v.kind === 'Feedback' ? 'feedback' : `a research ${v.kind.toLowerCase()}`}: “${v.title}”.`, created.id, TRIAGE_ROLES,
          v.kind === 'Feedback' ? 'New feedback from the public' : 'New public research submission',
          v.kind === 'Feedback' ? 'public_feedback' : 'public_research_submission',
          v.kind === 'Feedback' ? 'Feedback' : 'Requests', handler?.id || null])
        await audit(client, null, 'PUBLIC_RESEARCH_SUBMISSION_RECEIVED', 'public_research_submission', created.id, {reference, kind: v.kind, organisation: v.organisation})
        return created
      })
      res.status(201).json({reference: row.reference})
    } catch (error) { next(error) }
  })

  const requireTriage = (req, res, next) => (TRIAGE_ROLES.includes(req.user.role)
    ? next()
    : res.status(403).json({error: 'Only a Deputy Director, the Director or a System Admin can read public submissions.'}))

  app.get('/api/public-research-submissions', authenticate, requireTriage, async (req, res, next) => {
    try {
      res.json((await query(`SELECT s.*,d.name decided_by_name,r.reference request_reference
        FROM public_research_submissions s LEFT JOIN users d ON d.id=s.decided_by LEFT JOIN research_requests r ON r.id=s.request_id
        ORDER BY (s.status='New') DESC, s.created_at DESC LIMIT 500`)).rows)
    } catch (error) { next(error) }
  })

  const loadNew = async (client, id) => {
    const row = (await client.query('SELECT * FROM public_research_submissions WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!row) throw Object.assign(new Error('Submission not found.'), {statusCode: 404})
    if (row.status !== 'New') throw Object.assign(new Error('This submission has already been handled.'), {statusCode: 409})
    return row
  }

  // Log as a research request: it then follows the usual triage (accept and assign, or decline).
  app.post('/api/public-research-submissions/:id/log', authenticate, requireTriage, async (req, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id)
      const result = await transaction(async (client) => {
        const row = await loadNew(client, id)
        if (row.kind === 'Feedback') throw Object.assign(new Error('Feedback is not a research request. Mark it as read instead.'), {statusCode: 409})
        const reference = await nextReference(client, 'RRQ', 'research_requests')
        const contact = [row.email, row.phone].filter(Boolean).join(' · ')
        const background = `${row.kind === 'Proposal' ? 'Research proposal' : 'Research request'} sent from the public form (${row.reference}).\n\n${row.description}`
        const request = (await client.query(`INSERT INTO research_requests(reference,requesting_institution,requester_name,requester_contact,received_via,received_on,topic,background,urgency,logged_by)
          VALUES($1,$2,$3,$4,'Online form',$5::date,$6,$7,'Routine',$8) RETURNING id,reference`,
        [reference, row.organisation, row.submitter_name, contact.slice(0, 200), row.created_at.toISOString().slice(0, 10), row.title, background.slice(0, 6000), req.user.id])).rows[0]
        await client.query("UPDATE public_research_submissions SET status='Logged',decided_by=$1,decided_at=NOW(),request_id=$2 WHERE id=$3", [req.user.id, request.id, id])
        await audit(client, req.user.id, 'PUBLIC_RESEARCH_SUBMISSION_LOGGED', 'public_research_submission', id, {reference: row.reference, requestReference: request.reference})
        return {requestReference: request.reference}
      })
      res.json(result)
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  // Feedback is read and noted, not logged or declined.
  app.post('/api/public-research-submissions/:id/acknowledge', authenticate, requireTriage,
    validate(z.object({note: z.string().trim().max(2000).default('')})), async (req, res, next) => {
      try {
        const id = z.string().uuid().parse(req.params.id)
        await transaction(async (client) => {
          const row = await loadNew(client, id)
          await client.query("UPDATE public_research_submissions SET status='Acknowledged',decided_by=$1,decided_at=NOW(),decision_note=$2 WHERE id=$3", [req.user.id, req.validated.note, id])
          await audit(client, req.user.id, 'PUBLIC_RESEARCH_SUBMISSION_ACKNOWLEDGED', 'public_research_submission', id, {reference: row.reference, kind: row.kind})
        })
        res.json({ok: true})
      } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
        next(error)
      }
    })

  app.post('/api/public-research-submissions/:id/decline', authenticate, requireTriage,
    validate(z.object({note: z.string().trim().min(3, 'Say why it is declined.').max(2000)})), async (req, res, next) => {
      try {
        const id = z.string().uuid().parse(req.params.id)
        await transaction(async (client) => {
          const row = await loadNew(client, id)
          await client.query("UPDATE public_research_submissions SET status='Declined',decided_by=$1,decided_at=NOW(),decision_note=$2 WHERE id=$3", [req.user.id, req.validated.note, id])
          await audit(client, req.user.id, 'PUBLIC_RESEARCH_SUBMISSION_DECLINED', 'public_research_submission', id, {reference: row.reference})
        })
        res.json({ok: true})
      } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
        next(error)
      }
    })
}
