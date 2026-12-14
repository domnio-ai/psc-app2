import { isOrganisationScopeRole } from '../scope.js'

const scopedIds = (user, ids) => new Set(Array.isArray(ids) ? ids : [user.id])

export function canAccessMeetingRecord(user, meeting, scopeIds) {
  if (!user || !meeting) return false
  if (isOrganisationScopeRole(user.role)) return true

  const ids = scopedIds(user, scopeIds)
  return [meeting.created_by, meeting.chair_id, meeting.secretary_id].some(id => id && ids.has(id))
    || meeting.reviewer_id === user.id
    || meeting.schedule_approver_id === user.id
    || meeting.has_scoped_participant === true
    // Assigned meeting-action owners, and owners/reviewers of linked central tasks, may open the meeting.
    || meeting.has_scoped_action_assignee === true
}

export function canManageMeetingRecord(user, meeting, scopeIds) {
  if (!user || !meeting) return false
  if (isOrganisationScopeRole(user.role)) return true

  const ids = scopedIds(user, scopeIds)
  return [meeting.created_by, meeting.chair_id, meeting.secretary_id].some(id => id && ids.has(id))
}
