import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8')

function loadHelper() {
  const labels = source.match(/const TASK_REPORT_STATUS_LABELS=\{[^\n]+\}/)?.[0]
  const fn = source.match(/function withCurrentTaskReportStatus\(html,status\)\{[\s\S]*?\n\}/)?.[0]
  assert.ok(labels && fn, 'status helper is present')
  return new Function(`${labels}\n${fn}\nreturn withCurrentTaskReportStatus`)()
}

const frozen = '<p class="app2-task-report-kicker">TASK REPORT · WORKING DRAFT</p><h1>T</h1>' +
  '<p class="app2-task-report-meta-item"><strong>Status:</strong><span>Draft</span></p>'

test('a frozen task report copy shows the report status now, not "Draft"', () => {
  const withStatus = loadHelper()
  const pending = withStatus(frozen, 'Ready for Integration')
  assert.match(pending, /TASK REPORT · SUBMITTED FOR REVIEW/)
  assert.match(pending, /<strong>Status:<\/strong><span>Pending review<\/span>/)
  assert.doesNotMatch(pending, /WORKING DRAFT/)
  assert.match(withStatus(frozen, 'Accepted'), /TASK REPORT · APPROVED[\s\S]*<span>Approved<\/span>/)
  assert.equal(withStatus(frozen, 'Draft'), frozen)
  assert.match(source, /html:withCurrentTaskReportStatus\(immutable\.html_snapshot,task\.contribution_status\)/)
})
