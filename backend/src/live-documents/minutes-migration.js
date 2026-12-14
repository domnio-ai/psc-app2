// Meeting minutes written before live documents (spec 7.8): the latest stored minutes version
// (meeting_minutes.content, generated Markdown or editor HTML) becomes the meeting's live document.
// Its `##` headings become sections; anything before the first one becomes "Meeting details".
// Converted as assignment reports are, with a `migration` snapshot keeping the original text.
// On submit (and before a Repository draft or PDF), the live text is written back to the minutes
// version as HTML, which the reviewer, the PDF and the Repository publication read.
import crypto from 'node:crypto'
import { query, transaction } from '../db.js'
import { sanitizeTaskReportHtml } from '../task-report-formatting.js'
import { writeAssetFile } from './assets.js'
import { convertAssignmentReport } from './assignment-report-migration.js'
import { MEETING_MINUTES, findMeetingMinutesDocumentId, insertMeetingMinutesDocument } from './document-service.js'
import { flushLiveDocument } from './store-flush.js'
import { escapeHtml, problemNote } from './task-report-migration.js'

export const MEETING_DETAILS_KEY = 'meeting-details'
const MEETING_DETAILS_TITLE = 'Meeting details'
const KNOWN_HTML_BLOCK = /<(?:h[1-6]|p|div|ul|ol|li|table|blockquote|br|hr)(?:\s|\/?>)/i

/** Generated minutes are Markdown-like text; edited minutes are HTML. Returns HTML either way. */
export const minutesToHtml = (content) => {
  const source = String(content ?? '')
  if (!source.trim()) return ''
  if (KNOWN_HTML_BLOCK.test(source)) return source
  const output = []
  let listTag = null
  const closeList = () => {
    if (listTag) output.push(`</${listTag}>`)
    listTag = null
  }
  for (const rawLine of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      closeList()
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      closeList()
      output.push(`<h${heading[1].length}>${escapeHtml(heading[2])}</h${heading[1].length}>`)
      continue
    }
    const bullet = /^[-*+]\s+(.+)$/.exec(line)
    const numbered = /^\d+[.)]\s+(.+)$/.exec(line)
    const item = bullet || numbered
    if (item) {
      const tag = bullet ? 'ul' : 'ol'
      if (listTag !== tag) {
        closeList()
        output.push(`<${tag}>`)
        listTag = tag
      }
      output.push(`<li>${escapeHtml(item[1])}</li>`)
      continue
    }
    closeList()
    output.push(`<p>${escapeHtml(line)}</p>`)
  }
  closeList()
  return output.join('')
}

const decodeEntities = (value) =>
  String(value)
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

const slug = (title) =>
  String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'section'

/** The minutes split at their level-2 headings, as `{ id, section_key, title, content }`. Pure. */
export const minutesSections = (content) => {
  const html = minutesToHtml(content)
  const heading = /<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi
  const sections = []
  const used = new Set()
  const add = (title, body, key = slug(title)) => {
    let unique = key
    for (let n = 2; used.has(unique); n += 1) unique = `${key}-${n}`
    used.add(unique)
    sections.push({ id: crypto.randomUUID(), section_key: unique, title, content: body })
  }
  let match = heading.exec(html)
  const lead = html.slice(0, match ? match.index : html.length)
  if (lead.replace(/<[^>]+>/g, '').trim()) add(MEETING_DETAILS_TITLE, lead, MEETING_DETAILS_KEY)
  while (match) {
    const title = decodeEntities(match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() || 'Untitled section'
    const start = match.index + match[0].length
    const next = heading.exec(html)
    add(title, html.slice(start, next ? next.index : html.length))
    match = next
  }
  return sections
}

const latestMinutes = async (meetingId, run = query) =>
  (await run('SELECT id, version_no, status, content FROM meeting_minutes WHERE meeting_id=$1 ORDER BY version_no DESC LIMIT 1', [meetingId])).rows[0]

/**
 * Creates a meeting's live minutes document from its latest minutes version. Returns
 * `{ status: 'created' | 'exists' | 'would create' | 'none', document?, problems? }`; `none` when the
 * meeting has no minutes yet. With `apply: false` it converts and checks only. Running it again changes nothing.
 */
export async function migrateMeetingMinutes(meetingId, { createdBy = null, apply = true } = {}) {
  const meeting = (await query('SELECT id, created_by FROM meetings WHERE id=$1', [meetingId])).rows[0]
  if (!meeting) return { status: 'none' }
  const existing = (
    await query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [MEETING_MINUTES.kind, MEETING_MINUTES.entityType, meeting.id])
  ).rows[0]
  if (existing) return { status: 'exists', document: existing }
  const minute = await latestMinutes(meeting.id)
  if (!minute) return { status: 'none' }
  const documentId = crypto.randomUUID()
  const converted = convertAssignmentReport(minutesSections(minute.content), documentId)
  if (!apply) return { status: 'would create', problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }

  for (const asset of converted.assets) await writeAssetFile(documentId, asset.bytes)
  const author = createdBy ?? meeting.created_by
  return transaction(async (client) => {
    const { document, created } = await insertMeetingMinutesDocument(client, meeting.id, { id: documentId, createdBy: author, state: converted.state })
    if (!created) return { status: 'exists', document }
    for (const asset of converted.assets) {
      await client.query(
        `INSERT INTO document_assets(id, document_id, storage_key, mime_type, bytes, sha256, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [asset.id, documentId, `documents/${documentId}/${asset.sha256}`, asset.mimeType, asset.bytes.length, asset.sha256, author],
      )
    }
    if (converted.sectionCount) {
      await client.query(
        `INSERT INTO document_snapshots(document_id, number, reason, ydoc, content_json, html, created_by, template_id, note)
         SELECT s.document_id, 1, 'migration', s.ydoc, s.content_json, $2, $3, d.template_id, $4
           FROM document_state s JOIN documents d ON d.id=s.document_id WHERE s.document_id=$1`,
        [documentId, String(minute.content ?? ''), author, problemNote(converted.problems)],
      )
    }
    return { status: 'created', document, problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }
  })
}

/** Every meeting with minutes and no live minutes document. With `apply`, creates them; otherwise converts and checks only. */
export async function runMeetingMinutesMigration({ apply = false, log = () => {} } = {}) {
  const meetings = (
    await query(
      `SELECT m.id, m.title FROM meetings m
        WHERE EXISTS (SELECT 1 FROM meeting_minutes mm WHERE mm.meeting_id=m.id)
          AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.kind='meeting_minutes' AND x.entity_type='meeting' AND x.entity_id=m.id)
        ORDER BY m.created_at, m.id`,
    )
  ).rows
  const result = { mode: apply ? 'apply' : 'dry-run', candidates: meetings.length, created: 0, existed: 0, flagged: [], failed: [], assets: 0 }
  for (const meeting of meetings) {
    try {
      const outcome = await migrateMeetingMinutes(meeting.id, { apply })
      if (outcome.status === 'exists') result.existed += 1
      else if (outcome.status !== 'none') {
        if (outcome.status === 'created') result.created += 1
        result.assets += outcome.assetCount
        if (outcome.problems.length) result.flagged.push({ meetingId: meeting.id, title: meeting.title, problems: outcome.problems })
      }
    } catch (error) {
      result.failed.push({ meetingId: meeting.id, title: meeting.title, error: error.message })
    }
    log(meeting.id)
  }
  return result
}

/** The live document's HTML as stored minutes: one `<h2>` per section; the meeting details lead without a heading. */
export const liveHtmlToMinutes = async (html) => {
  const { reportSectionsOfHtml } = await import('./export.js')
  return reportSectionsOfHtml(html)
    .map((section) =>
      section.templateKey === MEETING_DETAILS_KEY || !section.title
        ? section.content
        : `<h2>${escapeHtml(section.title)}</h2>${section.content}`,
    )
    .join('')
}

/** Asks the collab server to store the meeting's live minutes now; returns the document id, or null when there is none. */
export async function flushMeetingMinutes(meetingId) {
  const documentId = await findMeetingMinutesDocumentId(meetingId)
  if (documentId) await flushLiveDocument(documentId)
  return documentId
}

/**
 * The meeting's live minutes as stored minutes content, or null when it has none (flush first).
 * With a client, the document state is held until commit, so no store lands before the caller is done.
 */
export async function liveMinutesContent(meetingId, client = null) {
  const run = client ? (sql, params) => client.query(sql, params) : query
  const documentId = await findMeetingMinutesDocumentId(meetingId, client)
  if (!documentId) return null
  const { inlineLiveDocumentImages } = await import('./routes.js')
  const state = (await run(`SELECT html FROM document_state WHERE document_id=$1${client ? ' FOR UPDATE' : ''}`, [documentId])).rows[0]
  const html = await inlineLiveDocumentImages(documentId, sanitizeTaskReportHtml(state?.html || ''), run)
  return liveHtmlToMinutes(html)
}

/** Copies the live minutes into the minutes version `minuteId`, in the caller's transaction. Returns the content, or null. */
export async function writeLiveMinutesBack(client, meetingId, minuteId) {
  const content = await liveMinutesContent(meetingId, client)
  if (content === null) return null
  await client.query('UPDATE meeting_minutes SET content=$2, updated_at=NOW() WHERE id=$1', [minuteId, content])
  return content
}
