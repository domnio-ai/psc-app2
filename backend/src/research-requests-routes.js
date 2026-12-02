import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {PROPOSING_ROLES} from './research-proposals-routes.js'

// Feature 6: research request intake. Any PSC staff member logs a request received from a
// ministry or other body; a Deputy Director, Director or System Admin accepts or declines it.
// Accepting assigns an officer and creates a draft research proposal for them, pre-filled.
export const TRIAGE_ROLES = ['System Admin', 'Director', 'Deputy Director']
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date from the date picker.')

const requestSchema = z.object({
  requestingInstitution: z.string().trim().min(2).max(200),
  requesterName: z.string().trim().max(160).default(''),
  requesterContact: z.string().trim().max(200).default(''),
  receivedVia: z.enum(['Letter', 'Email', 'Phone', 'Meeting', 'Other']).default('Letter'),
  receivedOn: dateOnly,
  topic: z.string().trim().min(4).max(240),
  researchQuestion: z.string().trim().max(4000).default(''),
  background: z.string().trim().max(6000).default(''),
  urgency: z.enum(['Routine', 'Priority', 'Urgent']).default('Routine'),
  neededBy: dateOnly.nullable().default(null),
})

const selectRequests = `SELECT r.*,to_char(r.received_on,'YYYY-MM-DD') received_day,to_char(r.needed_by,'YYYY-MM-DD') needed_day,
  lb.name logged_by_name,a.name assigned_to_name,d.name decided_by_name,p.status proposal_status
  FROM research_requests r JOIN users lb ON lb.id=r.logged_by LEFT JOIN users a ON a.id=r.assigned_to
  LEFT JOIN users d ON d.id=r.decided_by LEFT JOIN research_proposals p ON p.id=r.proposal_id`

export function registerResearchRequestRoutes(app, {validate}) {
  app.get('/api/research-requests', authenticate, async (req, res, next) => {
    try {
      const rows = (await query(`${selectRequests} ORDER BY (r.status='Logged') DESC,
        CASE r.urgency WHEN 'Urgent' THEN 0 WHEN 'Priority' THEN 1 ELSE 2 END, r.received_on DESC LIMIT 500`)).rows
      res.json({canTriage: TRIAGE_ROLES.includes(req.user.role), requests: rows})
    } catch (error) { next(error) }
  })

  // Officers who can be given an accepted request to turn into a proposal.
  app.get('/api/research-requests/assignees', authenticate, async (req, res, next) => {
    try {
      res.json((await query('SELECT id,name,role,division FROM users WHERE active=TRUE AND role=ANY($1::text[]) ORDER BY name', [PROPOSING_ROLES])).rows)
    } catch (error) { next(error) }
  })

  app.post('/api/research-requests', authenticate, validate(requestSchema), async (req, res, next) => {
    try {
      const v = req.validated
      if (v.neededBy && v.neededBy < v.receivedOn) return res.status(400).json({error: 'The date needed cannot be before the date received.'})
      const row = await transaction(async (client) => {
        const year = v.receivedOn.slice(0, 4)
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`research-request-ref-${year}`])
        const next = Number((await client.query(`SELECT COALESCE(MAX(split_part(reference,'-',3)::int),0)+1 n FROM research_requests WHERE reference LIKE $1`, [`RRQ-${year}-%`])).rows[0].n)
        const reference = `RRQ-${year}-${String(next).padStart(4, '0')}`
        const created = (await client.query(`INSERT INTO research_requests(reference,requesting_institution,requester_name,requester_contact,received_via,received_on,topic,research_question,background,urgency,needed_by,logged_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [reference, v.requestingInstitution, v.requesterName, v.requesterContact, v.receivedVia, v.receivedOn, v.topic, v.researchQuestion, v.background, v.urgency, v.neededBy, req.user.id])).rows[0]
        // Tell the people who triage that a request is waiting.
        await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key)
          SELECT id,'New research request to triage',$1,'research_request',$2,$3,'Research Workspace','Requests','research-request:'||$2::text||':'||id::text
          FROM users WHERE active=TRUE AND role=ANY($4::text[]) AND id<>$5
          ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,
        [`${reference}: ${v.requestingInstitution} asks for research on “${v.topic}”.`, created.id, v.urgency === 'Urgent' ? 'High' : 'Normal', TRIAGE_ROLES, req.user.id])
        await audit(client, req.user.id, 'RESEARCH_REQUEST_LOGGED', 'research_request', created.id, {reference, institution: v.requestingInstitution})
        return created
      })
      res.status(201).json((await query(`${selectRequests} WHERE r.id=$1`, [row.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  app.post('/api/research-requests/:id/decision', authenticate, validate(z.object({
    decision: z.enum(['Accept', 'Decline']),
    note: z.string().trim().max(4000).default(''),
    assigneeId: z.string().uuid().nullable().default(null),
  })), async (req, res, next) => {
    try {
      if (!TRIAGE_ROLES.includes(req.user.role)) return res.status(403).json({error: 'Only a Deputy Director, Director or System Admin can accept or decline research requests.'})
      const {decision, note, assigneeId} = req.validated
      await transaction(async (client) => {
        const current = (await client.query("SELECT *,to_char(received_on,'YYYY-MM-DD') received_day FROM research_requests WHERE id=$1 FOR UPDATE", [req.params.id])).rows[0]
        if (!current) throw fail(404, 'Research request not found.')
        if (current.status !== 'Logged') throw fail(409, 'This request has already been decided.')
        if (decision === 'Decline') {
          if (note.length < 5) throw fail(400, 'Give the reason for declining, so it can be explained to the requester.')
          await client.query("UPDATE research_requests SET status='Declined',triage_note=$2,decided_by=$3,decided_at=NOW(),updated_at=NOW() WHERE id=$1", [current.id, note, req.user.id])
          await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,event_key) VALUES($1,'Research request declined',$2,'research_request',$3,'Normal',$4)
            ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`, [current.logged_by, `${current.reference} (${current.requesting_institution}) was declined: ${note}`, current.id, `research-request-declined:${current.id}`])
          await audit(client, req.user.id, 'RESEARCH_REQUEST_DECLINED', 'research_request', current.id, {note})
          return
        }
        if (!assigneeId) throw fail(400, 'Choose the officer who will prepare the research proposal.')
        const assignee = (await client.query('SELECT id,name,role FROM users WHERE id=$1 AND active=TRUE', [assigneeId])).rows[0]
        if (!assignee || !PROPOSING_ROLES.includes(assignee.role)) throw fail(400, 'Choose an active Researcher or Assistant Director to prepare the proposal.')
        const justification = [
          `Requested by ${current.requesting_institution}${current.requester_name ? ` (${current.requester_name})` : ''} by ${current.received_via.toLowerCase()} on ${current.received_day}. Reference ${current.reference}.`,
          current.background,
          note ? `Triage note: ${note}` : '',
        ].filter(Boolean).join('\n\n')
        const proposal = (await client.query(`INSERT INTO research_proposals(title,research_question,justification,expected_end,proposer_id,request_id)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [current.topic, current.research_question, justification, current.needed_by, assignee.id, current.id])).rows[0]
        await client.query('INSERT INTO research_proposal_events(proposal_id,user_id,action,note) VALUES($1,$2,$3,$4)', [proposal.id, req.user.id, 'CREATED', `Created from research request ${current.reference}.`])
        await client.query("UPDATE research_requests SET status='Accepted',triage_note=$2,assigned_to=$3,proposal_id=$4,decided_by=$5,decided_at=NOW(),updated_at=NOW() WHERE id=$1", [current.id, note, assignee.id, proposal.id, req.user.id])
        for (const [userId, title, body, key] of [
          [assignee.id, 'Prepare a research proposal', `${current.reference} from ${current.requesting_institution}: “${current.topic}”. A draft proposal is ready for you in Research › Proposals.`, `research-request-assigned:${current.id}`],
          [current.logged_by, 'Research request accepted', `${current.reference} was accepted; ${assignee.name} will prepare the proposal.`, `research-request-accepted:${current.id}`],
        ]) {
          if (userId === req.user.id) continue
          await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key) VALUES($1,$2,$3,'research_request',$4,'Normal','Research Workspace','Proposals',$5)
            ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`, [userId, title, body, current.id, key])
        }
        await audit(client, req.user.id, 'RESEARCH_REQUEST_ACCEPTED', 'research_request', current.id, {assigneeId: assignee.id, proposalId: proposal.id})
      })
      res.json((await query(`${selectRequests} WHERE r.id=$1`, [req.params.id])).rows[0])
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })
}
