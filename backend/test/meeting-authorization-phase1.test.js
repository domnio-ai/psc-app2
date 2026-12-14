import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

process.env.DATABASE_URL = 'postgresql://app2_test:app2_test@127.0.0.1:0/app2_meeting_authz_isolated'
process.env.JWT_SECRET = 'phase-one-meeting-authorization-test-secret-not-production-001'

const { canAccessMeetingRecord, canManageMeetingRecord } = await import('../src/meetings/meeting-authorization.js')

const manager = { id: 'manager', role: 'Deputy Director' }
const outsideCoreRoles = { created_by: 'other-owner', chair_id: 'other-chair', secretary_id: 'other-secretary' }

test('a participant can read an authorised meeting without gaining management authority', () => {
  const meeting = { ...outsideCoreRoles, has_scoped_participant: true }
  assert.equal(canAccessMeetingRecord({ id: 'researcher', role: 'Researcher' }, meeting, ['researcher']), true)
  assert.equal(canManageMeetingRecord({ id: 'researcher', role: 'Researcher' }, meeting, ['researcher']), false)
})

test('a manager cannot manage a meeting merely because a subordinate is a participant', () => {
  const meeting = { ...outsideCoreRoles, has_scoped_participant: true }
  assert.equal(canAccessMeetingRecord(manager, meeting, ['manager', 'subordinate']), true)
  assert.equal(canManageMeetingRecord(manager, meeting, ['manager', 'subordinate']), false)
})

test('the creator, chair and secretary retain meeting management authority', () => {
  for (const field of ['created_by', 'chair_id', 'secretary_id']) {
    const meeting = { ...outsideCoreRoles, [field]: 'operator' }
    assert.equal(canManageMeetingRecord({ id: 'operator', role: 'Researcher' }, meeting, ['operator']), true, field)
  }
})

test('authorised management scope retains access when the meeting lead is within the manager subtree', () => {
  const meeting = { ...outsideCoreRoles, chair_id: 'subordinate', has_scoped_participant: false }
  assert.equal(canManageMeetingRecord(manager, meeting, ['manager', 'subordinate']), true)
})

test('organisation-scope administrators retain meeting management authority', () => {
  const meeting = { ...outsideCoreRoles, has_scoped_participant: false }
  assert.equal(canManageMeetingRecord({ id: 'director', role: 'Director' }, meeting, ['director']), true)
  assert.equal(canManageMeetingRecord({ id: 'admin', role: 'System Admin' }, meeting, ['admin']), true)
})

test('reviewer and schedule approver retain their read access without becoming managers', () => {
  const meeting = { ...outsideCoreRoles, reviewer_id: 'reviewer', schedule_approver_id: 'approver' }
  assert.equal(canAccessMeetingRecord({ id: 'reviewer', role: 'Researcher' }, meeting, ['reviewer']), true)
  assert.equal(canAccessMeetingRecord({ id: 'approver', role: 'Researcher' }, meeting, ['approver']), true)
  assert.equal(canManageMeetingRecord({ id: 'reviewer', role: 'Researcher' }, meeting, ['reviewer']), false)
})

test('main meeting and live-conference routes share the same management policy', () => {
  const mainRoutes = fs.readFileSync(new URL('../src/meetings/meetings-routes.js', import.meta.url), 'utf8')
  const liveRoutes = fs.readFileSync(new URL('../src/meetings/live-conference.js', import.meta.url), 'utf8')
  assert.match(mainRoutes, /canManageMeetingRecord/)
  assert.match(liveRoutes, /canManageMeetingRecord/)
  assert.match(liveRoutes, /isHost:canManageMeeting/)
})
