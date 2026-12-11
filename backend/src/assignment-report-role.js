// Who someone is on an assignment report: 'Manager', 'Lead', 'Reviewer', 'Contributor' or null.
// Shared by the API and the live-editing server, so both decide access the same way.
import {query} from './db.js'
import {canAccessAssignment,canManageAssignment} from './scope.js'

export const resolvedAssignmentLead=async(assignmentId)=>(await query(`SELECT u.id,u.name,u.email,am.member_role
  FROM assignment_members am JOIN users u ON u.id=am.user_id
  WHERE am.assignment_id=$1::uuid
  ORDER BY CASE WHEN LOWER(TRIM(am.member_role))='lead' THEN 0 ELSE 1 END,am.assigned_at,am.user_id
  LIMIT 1`,[assignmentId])).rows[0]||null
export const assignmentDocumentRole=async(user,document)=>{
  if(document?.context==='Assignment'&&document?.context_id&&await canManageAssignment(user,document.context_id))return 'Manager'
  if(document?.context!=='Assignment'||!document?.context_id||!user?.id)return null
  const membership=(await query(`SELECT member_role FROM assignment_members WHERE assignment_id=$1::uuid AND user_id=$2::uuid LIMIT 1`,[document.context_id,user.id])).rows[0]
  const memberRole=String(membership?.member_role||'').trim().toLowerCase()
  if(memberRole==='lead')return 'Lead'
  if(memberRole==='reviewer')return 'Reviewer'
  const namedLead=await resolvedAssignmentLead(document.context_id)
  const normalizeIdentity=value=>String(value||'').trim().replace(/\s+/g,' ').toLowerCase()
  if(namedLead&&(namedLead.id===user.id||(normalizeIdentity(namedLead.name)===normalizeIdentity(user.name)&&await canAccessAssignment(user,document.context_id))))return 'Lead'
  const legacy=(await query(`SELECT a.created_by,
    (SELECT COUNT(*)::int FROM assignment_members am WHERE am.assignment_id=a.id AND am.member_role='Lead') lead_count,
    (SELECT am.user_id FROM assignment_members am WHERE am.assignment_id=a.id ORDER BY am.assigned_at,am.user_id LIMIT 1) fallback_lead_id
    FROM assignments a WHERE a.id=$1::uuid`,[document.context_id])).rows[0]
  if(legacy&&Number(legacy.lead_count||0)===0&&(legacy.fallback_lead_id===user.id||(!legacy.fallback_lead_id&&legacy.created_by===user.id)))return 'Lead'
  if(memberRole)return 'Contributor'
  return null
}
