import {z} from 'zod'
import {authenticate,isManagementRole} from '../auth.js'
import {audit} from '../audit.js'
import {query,transaction} from '../db.js'

// Recommendation tracking. Every recommendation from a completed report is owned by a named
// PSC officer, who records the progress the receiving institution reports. Everyone can read
// the register; managers add recommendations; the owner, the creator and managers record progress.
export const RECOMMENDATION_STATUSES=['Not started','In progress','Implemented','Not accepted']
const OPEN_STATUSES=['Not started','In progress']
const readableDay=value=>{const [y,m,d]=String(value).split('-').map(Number);return new Date(Date.UTC(y,m-1,d)).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})}
const nairobiTodaySql="(now() AT TIME ZONE 'Africa/Nairobi')::date"

const dateOnly=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Choose a valid date from the date picker.')
const createSchema=z.object({
  sourceType:z.enum(['research','assignment','other']).default('other'),
  sourceId:z.string().uuid().nullable().default(null),
  sourceTitle:z.string().trim().min(3).max(240),
  recommendation:z.string().trim().min(5).max(4000),
  targetInstitution:z.string().trim().min(2).max(200),
  ownerId:z.string().uuid(),
  dueDate:dateOnly.nullable().default(null),
})
const updateSchema=z.object({
  status:z.enum(RECOMMENDATION_STATUSES).optional(),
  progressNote:z.string().trim().max(4000).optional(),
  evidence:z.string().trim().max(4000).optional(),
  ownerId:z.string().uuid().optional(),
  dueDate:dateOnly.nullable().optional(),
  targetInstitution:z.string().trim().min(2).max(200).optional(),
  recommendation:z.string().trim().min(5).max(4000).optional(),
})

const selectRecommendations=`SELECT r.*,to_char(r.due_date,'YYYY-MM-DD') due_day,o.name owner_name,o.role owner_role,c.name created_by_name,
  (r.status=ANY($1::text[]) AND r.due_date IS NOT NULL AND r.due_date<${nairobiTodaySql}) overdue
  FROM report_recommendations r JOIN users o ON o.id=r.owner_id JOIN users c ON c.id=r.created_by`

export const canEditRecommendationDetails=(user,row)=>isManagementRole(user.role)||row.created_by===user.id
export const canRecordRecommendationProgress=(user,row)=>row.owner_id===user.id||canEditRecommendationDetails(user,row)

async function notifyOwner(client,row,actorId,title,body){
  if(row.owner_id===actorId)return
  await client.query(`INSERT INTO notifications(user_id,title,body,entity_type,entity_id,priority,target_workspace,target_tab,event_key)
    VALUES($1,$2,$3,'recommendation',$4,'Normal','Reports','Recommendations',$5)
    ON CONFLICT(user_id,event_key) WHERE event_key IS NOT NULL DO NOTHING`,
  [row.owner_id,title,body,row.id,`recommendation-owner:${row.id}:${row.owner_id}`])
}

export function registerRecommendationRoutes(app,{validate}){
  app.get('/api/recommendations',authenticate,async(req,res,next)=>{try{
    const rows=(await query(`${selectRecommendations} ORDER BY (r.status=ANY($1::text[])) DESC,r.due_date ASC NULLS LAST,r.created_at DESC LIMIT 1000`,[OPEN_STATUSES])).rows
    res.json(rows.map(row=>({...row,can_update:canRecordRecommendationProgress(req.user,row),can_edit:canEditRecommendationDetails(req.user,row)})))
  }catch(error){next(error)}})

  // Owner picker for everyone who may add or reassign; avoids the manager-only /api/users list.
  app.get('/api/recommendations/owners',authenticate,async(_req,res,next)=>{try{
    res.json((await query("SELECT id,name,role,division FROM users WHERE active=TRUE ORDER BY name,role")).rows)
  }catch(error){next(error)}})

  app.get('/api/recommendations/sources',authenticate,async(_req,res,next)=>{try{
    const [research,assignments]=await Promise.all([
      query("SELECT id,title,status FROM research_projects WHERE status IN('Under Review','Completed','Archived') ORDER BY updated_at DESC LIMIT 300"),
      query("SELECT id,title,status FROM assignments WHERE status IN('Ready for Review','Completed') ORDER BY updated_at DESC LIMIT 300"),
    ])
    res.json([...research.rows.map(row=>({...row,type:'research'})),...assignments.rows.map(row=>({...row,type:'assignment'}))])
  }catch(error){next(error)}})

  app.post('/api/recommendations',authenticate,validate(createSchema),async(req,res,next)=>{try{
    if(!isManagementRole(req.user.role))return res.status(403).json({error:'Only managers can add recommendations to the register.'})
    const input=req.validated
    if(input.sourceType!=='other'&&!input.sourceId)return res.status(400).json({error:'Choose the report this recommendation comes from.'})
    const row=await transaction(async client=>{
      const owner=(await client.query('SELECT id FROM users WHERE id=$1 AND active=TRUE',[input.ownerId])).rows[0]
      if(!owner)throw Object.assign(new Error('Choose an active PSC officer as the owner.'),{statusCode:400})
      const created=(await client.query(`INSERT INTO report_recommendations(source_type,source_id,source_title,recommendation,target_institution,owner_id,due_date,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING *`,
      [input.sourceType,input.sourceType==='other'?null:input.sourceId,input.sourceTitle,input.recommendation,input.targetInstitution,input.ownerId,input.dueDate,req.user.id])).rows[0]
      await client.query('INSERT INTO report_recommendation_updates(recommendation_id,user_id,from_status,to_status,note) VALUES($1,$2,NULL,$3,$4)',[created.id,req.user.id,created.status,'Recommendation added to the register.'])
      await notifyOwner(client,created,req.user.id,'Recommendation assigned to you',`Follow up “${input.sourceTitle}” with ${input.targetInstitution}${input.dueDate?` by ${readableDay(input.dueDate)}`:''}.`)
      await audit(client,req.user.id,'RECOMMENDATION_CREATED','recommendation',created.id,{sourceType:created.source_type,sourceId:created.source_id,ownerId:created.owner_id,dueDate:input.dueDate})
      return created
    })
    res.status(201).json(row)
  }catch(error){next(error)}})

  app.patch('/api/recommendations/:id',authenticate,validate(updateSchema),async(req,res,next)=>{try{
    const input=req.validated
    const row=await transaction(async client=>{
      const current=(await client.query('SELECT * FROM report_recommendations WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0]
      if(!current)throw Object.assign(new Error('Recommendation not found.'),{statusCode:404})
      if(!canRecordRecommendationProgress(req.user,current))throw Object.assign(new Error('Only the owner, the person who added it or a manager can update this recommendation.'),{statusCode:403})
      const detailChange=['ownerId','dueDate','targetInstitution','recommendation'].some(key=>input[key]!==undefined)
      if(detailChange&&!canEditRecommendationDetails(req.user,current))throw Object.assign(new Error('Only the person who added it or a manager can change the owner, due date or wording.'),{statusCode:403})
      const status=input.status??current.status
      const evidence=input.evidence??current.evidence
      if(status==='Implemented'&&!evidence.trim())throw Object.assign(new Error('Record the evidence of implementation before marking it implemented.'),{statusCode:400})
      if(input.ownerId&&input.ownerId!==current.owner_id){
        const owner=(await client.query('SELECT id FROM users WHERE id=$1 AND active=TRUE',[input.ownerId])).rows[0]
        if(!owner)throw Object.assign(new Error('Choose an active PSC officer as the owner.'),{statusCode:400})
      }
      const updated=(await client.query(`UPDATE report_recommendations SET status=$2::varchar,progress_note=$3::text,evidence=$4::text,owner_id=$5::uuid,due_date=$6::date,target_institution=$7::varchar,recommendation=$8::text,
        implemented_at=CASE WHEN $2::varchar='Implemented' THEN COALESCE(implemented_at,NOW()) ELSE NULL END,updated_by=$9::uuid,updated_at=NOW() WHERE id=$1::uuid RETURNING *`,
      [current.id,status,input.progressNote??current.progress_note,evidence,input.ownerId??current.owner_id,input.dueDate!==undefined?input.dueDate:current.due_date,input.targetInstitution??current.target_institution,input.recommendation??current.recommendation,req.user.id])).rows[0]
      if(status!==current.status||input.progressNote!==undefined||input.evidence!==undefined)
        await client.query('INSERT INTO report_recommendation_updates(recommendation_id,user_id,from_status,to_status,note,evidence) VALUES($1,$2,$3,$4,$5,$6)',[current.id,req.user.id,current.status,status,input.progressNote??'',input.evidence??''])
      if(updated.owner_id!==current.owner_id)await notifyOwner(client,updated,req.user.id,'Recommendation assigned to you',`Follow up “${updated.source_title}” with ${updated.target_institution}.`)
      await audit(client,req.user.id,'RECOMMENDATION_UPDATED','recommendation',current.id,{fromStatus:current.status,toStatus:status,ownerChanged:updated.owner_id!==current.owner_id,fields:Object.keys(input)})
      return updated
    })
    const full=(await query(`${selectRecommendations} WHERE r.id=$2`,[OPEN_STATUSES,row.id])).rows[0]
    res.json({...full,can_update:canRecordRecommendationProgress(req.user,full),can_edit:canEditRecommendationDetails(req.user,full)})
  }catch(error){if(error.statusCode)return res.status(error.statusCode).json({error:error.message});next(error)}})

  app.get('/api/recommendations/:id/updates',authenticate,async(req,res,next)=>{try{
    res.json((await query('SELECT u.*,p.name user_name FROM report_recommendation_updates u JOIN users p ON p.id=u.user_id WHERE u.recommendation_id=$1 ORDER BY u.created_at DESC',[req.params.id])).rows)
  }catch(error){next(error)}})
}
