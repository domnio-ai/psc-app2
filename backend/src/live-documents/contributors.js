// Who prepared a live document, and what each person did: the credit shown under "Prepared by"
// in the document control and counted in Reports & Analytics. Built only from what the app records:
// the document owner, the per-user edit log, and (for assignment reports) the task reports the
// report was assembled from. Nothing is estimated.
import { query } from '../db.js'

const ROLE_ORDER = { 'Lead author': 0, 'Co-author': 1, 'Task contributor': 2 }

/** Contributors of one document, lead author first. */
export async function documentContributors(documentId, run = query) {
  const document = (await run('SELECT id, kind, entity_id, owner_id FROM documents WHERE id=$1', [documentId])).rows[0]
  if (!document) return []
  return collectContributors({ ownerId: document.owner_id, documentId: document.id, reportId: document.kind === 'assignment_report' ? document.entity_id : null }, run)
}

/** Contributors of an assignment report, whether or not it has been opened in the live editor:
 *  without a live document, its author and the task reports it was assembled from. */
export async function assignmentReportContributors(reportId, run = query) {
  const live = (await run(`SELECT id FROM documents WHERE kind='assignment_report' AND entity_id=$1`, [reportId])).rows[0]
  if (live) return documentContributors(live.id, run)
  const report = (await run('SELECT created_by FROM generated_documents WHERE id=$1', [reportId])).rows[0]
  if (!report) return []
  return collectContributors({ ownerId: report.created_by, documentId: null, reportId }, run)
}

async function collectContributors({ ownerId, documentId, reportId }, run) {
  const [owner, editors, tasks] = await Promise.all([
    run('SELECT id, name, role, division FROM users WHERE id=$1', [ownerId]),
    documentId ? run(
      `SELECT u.id, u.name, u.role, u.division,
              SUM(log.edit_count)::int edits, COUNT(*)::int sessions,
              MIN(log.first_edit_at) first_edit_at, MAX(log.last_edit_at) last_edit_at
         FROM document_edit_log log JOIN users u ON u.id = log.user_id
        WHERE log.document_id = $1
        GROUP BY u.id, u.name, u.role, u.division`,
      [documentId],
    ) : { rows: [] },
    reportId
      ? run(
          `SELECT source.task_owner_id id, COALESCE(u.name, source.task_owner_name) name, u.role, u.division,
                  source.task_title, source.task_approved_at
             FROM assignment_report_sources source LEFT JOIN users u ON u.id = source.task_owner_id
            WHERE source.document_id = $1 AND source.task_owner_id IS NOT NULL
            ORDER BY source.created_at`,
          [reportId],
        )
      : { rows: [] },
  ])

  const people = new Map()
  const person = (row) => {
    const id = String(row.id)
    if (!people.has(id)) {
      people.set(id, { id, name: row.name || 'Unknown officer', title: row.role || '', team: row.division || '', role: 'Co-author', edits: 0, sessions: 0, firstEditAt: null, lastEditAt: null, tasks: [] })
    }
    return people.get(id)
  }
  if (owner.rows[0]) person(owner.rows[0]).role = 'Lead author'
  for (const row of editors.rows) {
    const entry = person(row)
    entry.edits = Number(row.edits || 0)
    entry.sessions = Number(row.sessions || 0)
    entry.firstEditAt = row.first_edit_at
    entry.lastEditAt = row.last_edit_at
  }
  for (const row of tasks.rows) {
    const entry = person(row)
    if (entry.role === 'Co-author' && !entry.edits) entry.role = 'Task contributor'
    entry.tasks.push({ title: row.task_title, approvedAt: row.task_approved_at })
  }
  return [...people.values()]
    .map((entry) => ({ ...entry, contribution: describe(entry) }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || b.edits - a.edits || a.name.localeCompare(b.name))
}

/** One plain sentence of what the person did. */
export function describe(entry) {
  const parts = []
  if (entry.edits) parts.push(`${entry.edits} edit${entry.edits === 1 ? '' : 's'} in ${entry.sessions} session${entry.sessions === 1 ? '' : 's'}`)
  if (entry.tasks.length) parts.push(`task report${entry.tasks.length === 1 ? '' : 's'}: ${entry.tasks.map((task) => task.title).join('; ')}`)
  if (!parts.length) return entry.role === 'Lead author' ? 'Owns the report' : 'No edits recorded'
  return parts.join(' · ')
}

/** Contributors of a task report, from its live document; empty when it has none. */
export async function taskReportContributors(taskId, run = query) {
  const row = (await run(`SELECT id FROM documents WHERE kind='task_report' AND entity_id=$1`, [taskId])).rows[0]
  return row ? documentContributors(row.id, run) : []
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

/** "Ann (Lead author), Ben (Co-author)": the one-line Prepared by. */
export const creditLine = (contributors, fallback = 'Not recorded') =>
  contributors.length ? contributors.map((person) => `${person.name} (${person.role})`).join(', ') : fallback

/** The Prepared by credit as an HTML table: name, role and what each person did. */
export const creditTableHtml = (contributors) =>
  contributors.length
    ? `<table class="app2-credit-table"><thead><tr><th>Name</th><th>Role</th><th>Contribution</th></tr></thead><tbody>${contributors
        .map((person) => `<tr><td><strong>${escapeHtml(person.name)}</strong>${person.title ? `<br><small>${escapeHtml(person.title)}</small>` : ''}</td><td>${escapeHtml(person.role)}</td><td>${escapeHtml(person.contribution)}</td></tr>`)
        .join('')}</tbody></table>`
    : ''
