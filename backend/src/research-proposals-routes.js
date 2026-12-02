import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query,transaction} from './db.js'

// Research proposals. Researchers and Assistant Directors write a concept note; their Deputy
// Director approves, returns or rejects it. Approval creates the research project in Planning,
// led by the proposer. Deputy Directors and above create research directly.
export const PROPOSING_ROLES=['Researcher','Assistant Director']
const OVERSIGHT_ROLES=['System Admin','Director']
const EDITABLE=['Draft','Returned']

const dateOnly=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Choose a valid date from the date picker.')
const fields={
  title:z.string().trim().min(4).max(240),
  conceptNote:z.string().trim().max(8000).default(''),
  researchQuestion:z.string().trim().max(4000).default(''),
  justification:z.string().trim().max(6000).default(''),
  objectives:z.string().trim().max(6000).default(''),
  methodology:z.string().trim().max(6000).default(''),
  resources:z.string().trim().max(4000).default(''),
  expectedStart:dateOnly.nullable().default(null),
  expectedEnd:dateOnly.nullable().default(null),
}
const proposalSchema=z.object(fields).superRefine((value,context)=>{
  if(value.expectedStart&&value.expectedEnd&&value.expectedEnd<value.expectedStart)context.addIssue({code:'custom',path:['expectedEnd'],message:'The expected finish cannot be before the start.'})
})
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode})

// The first Deputy Director above the proposer in the reporting line.
export async function reportingLineDeputyDirector(client,userId){
  return (await client.query(`WITH RECURSIVE line AS (
      SELECT u.id,u.supervisor_id,0 depth FROM users u WHERE u.id=$1
      UNION ALL SELECT s.id,s.supervisor_id,line.depth+1 FROM users s JOIN line ON s.id=line.supervisor_id WHERE line.depth<8)
    SELECT u.id,u.name FROM line JOIN users u ON u.id=line.id
    WHERE line.depth>0 AND u.role='Deputy Director' AND u.active=TRUE ORDER BY line.depth LIMIT 1`,[userId])).rows[0]||null
}

const selectProposals=`SELECT p.*,to_char(p.expected_start,'YYYY-MM-DD') start_day,to_char(p.expected_end,'YYYY-MM-DD') end_day,
  pr.name proposer_name,pr.role proposer_role,ap.name approver_name,dc.name decided_by_name
  FROM research_proposals p JOIN users pr ON pr.id=p.proposer_id LEFT JOIN users ap ON ap.id=p.approver_id LEFT JOIN users dc ON dc.id=p.decided_by`
const withRights=(user,row)=>({...row,
  can_edit:row.proposer_id===user.id&&EDITABLE.includes(row.status),
  can_open_project:Boolean(row.project_id)&&(row.proposer_id===user.id||OVERSIGHT_ROLES.includes(user.role)||(row.approver_id===user.id&&row.approver_from_line)),
  can_decide:row.approver_id===user.id&&row.status==='Submitted'})

async function notify(client,userId,title,body,proposalId,key){
  await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key)
    VALUES($1,$2,$3,'research_proposal',$4,'High','Research Workspace','Proposals',$5)
    ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,[userId,title,body,proposalId,key])
}
const logEvent=(client,proposalId,userId,action,note='')=>client.query('INSERT INTO research_proposal_events(proposal_id,user_id,action,note) VALUES($1,$2,$3,$4)',[proposalId,userId,action,note])

export function registerResearchProposalRoutes(app,{validate}){
  app.get('/api/research-proposals',authenticate,async(req,res,next)=>{try{
    const all=OVERSIGHT_ROLES.includes(req.user.role)
    const rows=(await query(`${selectProposals} WHERE $1::boolean OR p.proposer_id=$2 OR p.approver_id=$2
      ORDER BY (p.approver_id=$2 AND p.status='Submitted') DESC,p.updated_at DESC LIMIT 500`,[all,req.user.id])).rows
    res.json(rows.map(row=>withRights(req.user,row)))
  }catch(error){next(error)}})

  // Who will decide: the reporting-line Deputy Director, or a choice of Deputy Directors when the line has none.
  app.get('/api/research-proposals/approver',authenticate,async(req,res,next)=>{try{
    const approver=await reportingLineDeputyDirector({query},req.user.id)
    const choices=approver?[]:(await query("SELECT id,name,division FROM users WHERE role='Deputy Director' AND active=TRUE ORDER BY name")).rows
    res.json({canPropose:PROPOSING_ROLES.includes(req.user.role),approver,choices})
  }catch(error){next(error)}})

  app.get('/api/research-proposals/:id/events',authenticate,async(req,res,next)=>{try{
    const proposal=(await query('SELECT proposer_id,approver_id FROM research_proposals WHERE id=$1',[req.params.id])).rows[0]
    if(!proposal)return res.status(404).json({error:'Proposal not found.'})
    if(!OVERSIGHT_ROLES.includes(req.user.role)&&![proposal.proposer_id,proposal.approver_id].includes(req.user.id))return res.status(403).json({error:'You cannot view this proposal.'})
    res.json((await query('SELECT e.*,u.name user_name FROM research_proposal_events e JOIN users u ON u.id=e.user_id WHERE e.proposal_id=$1 ORDER BY e.created_at DESC',[req.params.id])).rows)
  }catch(error){next(error)}})

  app.post('/api/research-proposals',authenticate,validate(proposalSchema),async(req,res,next)=>{try{
    if(!PROPOSING_ROLES.includes(req.user.role))return res.status(403).json({error:'Deputy Directors and above create research directly with New research.'})
    const v=req.validated
    const row=await transaction(async client=>{
      const created=(await client.query(`INSERT INTO research_proposals(title,concept_note,research_question,justification,objectives,methodology,resources,expected_start,expected_end,proposer_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[v.title,v.conceptNote,v.researchQuestion,v.justification,v.objectives,v.methodology,v.resources,v.expectedStart,v.expectedEnd,req.user.id])).rows[0]
      await logEvent(client,created.id,req.user.id,'CREATED')
      await audit(client,req.user.id,'RESEARCH_PROPOSAL_CREATED','research_proposal',created.id,{title:v.title})
      return created
    })
    res.status(201).json(withRights(req.user,(await query(`${selectProposals} WHERE p.id=$1`,[row.id])).rows[0]))
  }catch(error){next(error)}})

  app.patch('/api/research-proposals/:id',authenticate,validate(proposalSchema),async(req,res,next)=>{try{
    const v=req.validated
    await transaction(async client=>{
      const current=(await client.query('SELECT * FROM research_proposals WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]
      if(!current)throw fail(404,'Proposal not found.')
      if(current.proposer_id!==req.user.id)throw fail(403,'Only the proposer can edit this proposal.')
      if(!EDITABLE.includes(current.status))throw fail(409,'Only a draft or returned proposal can be edited.')
      await client.query(`UPDATE research_proposals SET title=$2,concept_note=$3,research_question=$4,justification=$5,objectives=$6,methodology=$7,resources=$8,expected_start=$9,expected_end=$10,updated_at=NOW() WHERE id=$1`,
        [current.id,v.title,v.conceptNote,v.researchQuestion,v.justification,v.objectives,v.methodology,v.resources,v.expectedStart,v.expectedEnd])
      await audit(client,req.user.id,'RESEARCH_PROPOSAL_UPDATED','research_proposal',current.id,{title:v.title})
    })
    res.json(withRights(req.user,(await query(`${selectProposals} WHERE p.id=$1`,[req.params.id])).rows[0]))
  }catch(error){next(error)}})

  app.post('/api/research-proposals/:id/submit',authenticate,validate(z.object({approverId:z.string().uuid().optional()})),async(req,res,next)=>{try{
    await transaction(async client=>{
      const current=(await client.query('SELECT * FROM research_proposals WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]
      if(!current)throw fail(404,'Proposal not found.')
      if(current.proposer_id!==req.user.id)throw fail(403,'Only the proposer can submit this proposal.')
      if(!EDITABLE.includes(current.status))throw fail(409,'This proposal has already been submitted.')
      const missing=[['concept note','concept_note'],['research question','research_question'],['justification','justification'],['objectives','objectives'],['methodology','methodology'],['resources needed','resources']].filter(([,key])=>!String(current[key]).trim()).map(([label])=>label)
      if(missing.length)throw fail(409,`Complete the ${missing.join(', ')} before submitting.`)
      if(!current.expected_start||!current.expected_end)throw fail(409,'Set the expected start and finish dates before submitting.')
      let approver=await reportingLineDeputyDirector(client,req.user.id)
      const fromLine=Boolean(approver)
      if(!approver){
        if(!req.validated.approverId)throw fail(409,'You have no Deputy Director in your reporting line. Choose the Deputy Director who should decide.')
        approver=(await client.query("SELECT id,name FROM users WHERE id=$1 AND role='Deputy Director' AND active=TRUE",[req.validated.approverId])).rows[0]
        if(!approver)throw fail(400,'Choose an active Deputy Director.')
      }
      const submitted=(await client.query("UPDATE research_proposals SET status='Submitted',approver_id=$2,approver_from_line=$3,submitted_at=NOW(),updated_at=NOW() WHERE id=$1 RETURNING *",[current.id,approver.id,fromLine])).rows[0]
      await logEvent(client,current.id,req.user.id,current.status==='Returned'?'RESUBMITTED':'SUBMITTED')
      await notify(client,approver.id,'Research proposal awaiting your decision',`${req.user.name||'A researcher'} submitted “${current.title}” for approval.`,current.id,`proposal-submitted:${current.id}:${new Date(submitted.submitted_at).getTime()}`)
      await audit(client,req.user.id,'RESEARCH_PROPOSAL_SUBMITTED','research_proposal',current.id,{approverId:approver.id,resubmission:current.status==='Returned'})
    })
    res.json(withRights(req.user,(await query(`${selectProposals} WHERE p.id=$1`,[req.params.id])).rows[0]))
  }catch(error){next(error)}})

  app.post('/api/research-proposals/:id/decision',authenticate,validate(z.object({decision:z.enum(['Approve','Return','Reject']),note:z.string().trim().max(4000).default('')})),async(req,res,next)=>{try{
    const {decision,note}=req.validated
    await transaction(async client=>{
      const current=(await client.query('SELECT * FROM research_proposals WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]
      if(!current)throw fail(404,'Proposal not found.')
      if(current.approver_id!==req.user.id)throw fail(403,'Only the Deputy Director this proposal was submitted to can decide on it.')
      if(current.status!=='Submitted')throw fail(409,'This proposal is not awaiting a decision.')
      if(decision!=='Approve'&&note.length<5)throw fail(400,decision==='Return'?'Say what the proposer should change.':'Give the reason for rejecting the proposal.')
      const status={Approve:'Approved',Return:'Returned',Reject:'Rejected'}[decision]
      let projectId=null
      if(decision==='Approve'){
        const project=(await client.query(`INSERT INTO research_projects(title,summary,research_question,objectives,methodology,start_date,end_date,lead_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[current.title,current.concept_note,current.research_question,current.objectives,current.methodology,current.expected_start,current.expected_end,current.proposer_id])).rows[0]
        projectId=project.id
        await client.query('INSERT INTO research_activity(project_id,user_id,action,details) VALUES($1,$2,$3,$4)',[projectId,req.user.id,'CREATED_FROM_PROPOSAL',JSON.stringify({proposalId:current.id,justification:current.justification,resources:current.resources})])
        await audit(client,req.user.id,'RESEARCH_PROJECT_CREATED','research_project',projectId,{fromProposal:current.id,title:current.title})
      }
      await client.query('UPDATE research_proposals SET status=$2,decision_note=$3,decided_by=$4,decided_at=NOW(),project_id=COALESCE($5::uuid,project_id),updated_at=NOW() WHERE id=$1',[current.id,status,note,req.user.id,projectId])
      await logEvent(client,current.id,req.user.id,status.toUpperCase(),note)
      const body=decision==='Approve'?`“${current.title}” was approved. The research project is now in Planning with you as lead.`:decision==='Return'?`“${current.title}” was returned for changes: ${note}`:`“${current.title}” was not approved: ${note}`
      await notify(client,current.proposer_id,`Research proposal ${status.toLowerCase()}`,body,current.id,`proposal-decision:${current.id}:${status}:${Date.now()}`)
      await audit(client,req.user.id,`RESEARCH_PROPOSAL_${status.toUpperCase()}`,'research_proposal',current.id,{projectId,note})
    })
    res.json(withRights(req.user,(await query(`${selectProposals} WHERE p.id=$1`,[req.params.id])).rows[0]))
  }catch(error){next(error)}})

  app.delete('/api/research-proposals/:id',authenticate,async(req,res,next)=>{try{
    await transaction(async client=>{
      const current=(await client.query('SELECT * FROM research_proposals WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]
      if(!current)throw fail(404,'Proposal not found.')
      if(current.proposer_id!==req.user.id||current.status!=='Draft')throw fail(409,'Only the proposer can delete a proposal that has never been submitted.')
      await audit(client,req.user.id,'RESEARCH_PROPOSAL_DELETED','research_proposal',current.id,{title:current.title})
      await client.query('DELETE FROM research_proposals WHERE id=$1',[current.id])
    })
    res.status(204).end()
  }catch(error){next(error)}})
}
