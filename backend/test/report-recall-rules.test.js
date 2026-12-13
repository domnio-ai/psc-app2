import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Recall: a submitter may take a report back only until the reviewer acts.
// Approved, final or reviewed work stays closed; the submit buttons ask first.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const recall = read('backend/src/report-recall.js')
const meetings = read('backend/src/meetings/meetings-routes.js')
const app = read('backend/src/app.js')
const appTsx = read('src/App.tsx')
const builder = read('src/modules/assignments/components/AssignmentReportBuilder.tsx')
const minutesUi = read('src/modules/meetings/MeetingsWorkspace.tsx')
const confirm = read('src/components/ConfirmAction.tsx')

function routeBody(source, path) {
  const start = source.indexOf(path)
  assert.ok(start > 0, `${path} route is registered`)
  const next = source.indexOf('app.post(', start + path.length)
  return source.slice(start, next > 0 ? next : undefined)
}

test('recall routes are registered for every report area', () => {
  assert.match(app, /registerReportRecallRoutes\(app,/)
  for (const path of [
    "'/api/assignments/:id/tasks/:taskId/recall-report'",
    "'/api/assignment-reports/:id/recall'",
    "'/api/research/:id/report/versions/:versionId/recall'",
  ]) routeBody(recall, path)
  assert.match(meetings, /\/api\/meetings\/:id\/minutes\/recall/)
})

// 13 Dec 2026: opening a task report to read it no longer blocks a recall; a comment or decision does.
// The task owner or a manager of the assignment may recall it as well as the submitter.
test('a task report cannot be recalled once the reviewer commented or decided', () => {
  const body = routeBody(recall, "'/api/assignments/:id/tasks/:taskId/recall-report'")
  assert.match(body, /contribution_status !== 'Ready for Integration'/)
  assert.match(body, /version\.status !== 'Submitted'\) throw fail\(409, ACTED\)/)
  assert.doesNotMatch(body, /TASK_REPORT_REVIEW_STARTED/)
  assert.match(body, /reviewerCommentedSince\(client, 'task'/)
  assert.match(body, /canManageAssignment\(req\.user, task\.assignment_id\)/)
})

test('an assignment report can be recalled only while it is Submitted and uncommented', () => {
  const body = routeBody(recall, "'/api/assignment-reports/:id/recall'")
  assert.match(body, /current\.status !== 'Submitted'/)
  assert.match(body, /'Approved', 'Final'/)
  assert.match(body, /reviewerCommentedSince\(client, 'assignment'/)
})

test('a research report cannot be recalled once reviewed or commented on', () => {
  const body = routeBody(recall, "'/api/research/:id/report/versions/:versionId/recall'")
  assert.match(body, /version\.status !== 'Submitted' \|\| version\.reviewed_at\) throw fail\(409, ACTED\)/)
  assert.match(body, /reviewerCommentedSince\(client, 'research'/)
})

test('minutes can be recalled only before the reviewer decides', () => {
  const start = meetings.indexOf('/minutes/recall')
  const body = meetings.slice(start, start + 1500)
  assert.match(body, /requireManage\(/)
  assert.match(body, /latest\.status!=='Submitted'/)
})

test('the recalled reviewer is told, and the refusal names the return route', () => {
  assert.match(recall, /The reviewer has already acted on this report, so it can no longer be recalled\. Ask the reviewer to return it for changes\./)
  assert.match(recall, /archived_at/)
})

test('every submit asks first, with an acknowledgement tick', () => {
  assert.match(confirm, /acknowledge/)
  assert.match(confirm, /until .* starts the review, comments or decides|starts the review, comments or decides/)
  const submits = [
    [appTsx, 'statusOverride === "Ready for Integration"'],
    [appTsx, 'submitAssignmentReportForReview'],
    [appTsx, 'submitCompleteResearchReport'],
    [minutesUi, 'const submitMinutes = async'],
  ]
  for (const [source, marker] of submits) {
    const at = source.indexOf(marker)
    assert.ok(at > 0, `${marker} exists`)
    assert.match(source.slice(at, at + 4000), /confirmAction\(/, `${marker} confirms before submitting`)
  }
  assert.match(appTsx, /<ConfirmActionHost \/>/)
})

test('locked work shows who reopens it, and Recall only for the submitter', () => {
  assert.match(appTsx, /<LockedNotice[\s\S]{0,600}recallSelectedTaskReport/)
  assert.match(appTsx, /<LockedNotice[\s\S]{0,600}recallCompleteResearchReport/)
  assert.match(builder, /report\.status === "Submitted" && [^\n]*report\.submitted_by === currentUserId/)
  assert.match(minutesUi, /<LockedNotice[\s\S]{0,400}recallMinutes/)
})
