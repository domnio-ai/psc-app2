// Task reports written before live documents (Task 11): their stored content becomes the task's
// live report document. Used by the CLI (scripts/migrate-task-reports-to-live-documents.js) and,
// for a task the CLI has not reached yet, when its report is first opened.
//
// - report_mode 'blank': blank_content, split into sections at its top-level h1/h2 headings
//   (content before the first heading goes into an untitled first section);
// - otherwise one section per non-empty fixed column (FIXED_SECTIONS, in that order).
// Base64 images become document assets. A `migration` snapshot keeps the original stored HTML.
// The converted text is checked against the original (whitespace ignored); a difference, or an
// image the editor cannot hold, is reported and noted on the snapshot; the document is created anyway.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Window } from 'happy-dom'
import { query, transaction } from '../db.js'
import { sanitizeTaskReportHtml } from '../task-report-formatting.js'
import { ASSET_MAX_BYTES, IMAGE_SIGNATURES, assetUrl, sha256Of, writeAssetFile } from './assets.js'
import { insertTaskReportDocument } from './document-service.js'
import { htmlToJson, jsonToText, jsonToYdocState } from './render.js'

export const FIXED_SECTIONS = [
  ['contribution_summary', 'Work completed'],
  ['evidence_reviewed', 'Evidence reviewed'],
  ['contribution_findings', 'Findings'],
  ['contribution_recommendations', 'Recommendations'],
  ['contribution_challenges', 'Challenges or limitations'],
  ['contribution_next_actions', 'Next actions'],
]

const TASK_COLUMNS = `t.id, t.title, t.owner_id, t.report_mode, t.blank_content, ${FIXED_SECTIONS.map(([column]) => `t.${column}`).join(', ')}`
const HAPPY_DOM_SETTINGS = {
  disableJavaScriptEvaluation: true,
  disableJavaScriptFileLoading: true,
  disableCSSFileLoading: true,
  disableIframePageLoading: true,
  disableComputedStyleRendering: true,
}
// The markup test the task report renderer uses (taskReportContentHtml in app.js): a column with
// markup is HTML, anything else is plain text, one paragraph per line.
const MARKUP = /<\/?(?:p|br|h[1-6]|strong|b|em|i|u|s|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|colgroup|col|a|img|span|div|hr)\b|&(?:amp;)*lt;\s*\/?\s*(?:p|br|h[1-6]|strong|b|em|i|u|s|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|colgroup|col|a|img|span|div|hr)\b/i
const DATA_IMAGE = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i

export const escapeHtml = (value) =>
  String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Runs `use` on a parsed HTML body; the window is always closed. */
const withBody = (html, use) => {
  const window = new Window({ settings: HAPPY_DOM_SETTINGS })
  try {
    window.document.body.innerHTML = String(html ?? '')
    return use(window.document.body, window.document)
  } finally {
    window.happyDOM.abort()
    window.happyDOM.close()
  }
}

const plainParagraphs = (text) =>
  String(text).split(/\r?\n/).filter((line) => line.trim()).map((line) => `<p>${escapeHtml(line)}</p>`).join('')

/** A fixed column as the report shows it today (also an assignment report section). */
export const columnHtml = (value) => {
  const raw = String(value ?? '').trim()
  return MARKUP.test(raw) ? sanitizeTaskReportHtml(raw) : plainParagraphs(raw)
}

const textOfHtml = (html) => withBody(html, (body) => body.textContent ?? '')
const hasText = (html) => Boolean(textOfHtml(html).trim()) || /<img\b/i.test(String(html ?? ''))

const blankContentOf = (task) => String(task.blank_content ?? '')
const usesBlankContent = (task) => task.report_mode === 'blank' && hasText(sanitizeTaskReportHtml(blankContentOf(task)))
// The old editor saved an untouched field as `<p><br></p>`: a field counts only with text or an image.
const filledColumns = (task) => FIXED_SECTIONS.filter(([column]) => String(task[column] ?? '').trim() && hasText(columnHtml(task[column])))

/** Whether the task has report content written before live documents. */
export const hasLegacyContent = (task) => usesBlankContent(task) || filledColumns(task).length > 0

export const sectionHtml = (title, body, sectionId = null) =>
  `<section data-report-section${sectionId ? ` data-section-id="${escapeHtml(sectionId)}"` : ''}><h2 data-section-title>${escapeHtml(title)}</h2>${body.trim() ? body : '<p></p>'}</section>`

/** The blank document split at its top-level h1/h2 headings. */
const blankSections = (html) =>
  withBody(html, (body) => {
    // A single wrapping element (e.g. one <div> around everything) is not a level of its own.
    let root = body
    while (root.children.length === 1 && ['DIV', 'ARTICLE', 'SECTION', 'MAIN'].includes(root.children[0].tagName) &&
      Array.from(root.childNodes).every((node) => node === root.children[0] || (node.nodeType === 3 && !node.textContent.trim()))) {
      root = root.children[0]
    }
    const sections = []
    let current = null
    for (const node of Array.from(root.childNodes)) {
      if (node.nodeType === 1 && ['H1', 'H2'].includes(node.tagName)) {
        current = { title: (node.textContent ?? '').replace(/\s+/g, ' ').trim(), body: '' }
        sections.push(current)
        continue
      }
      const piece = node.nodeType === 1 ? node.outerHTML : node.nodeType === 3 ? escapeHtml(node.textContent) : ''
      if (!current) {
        if (!piece.trim()) continue
        current = { title: '', body: '' }
        sections.push(current)
      }
      current.body += piece
    }
    return sections
  })

/** The original stored HTML (kept on the migration snapshot) and the sections to convert. */
export const legacyReport = (task) => {
  if (usesBlankContent(task)) {
    return { original: blankContentOf(task), sections: blankSections(sanitizeTaskReportHtml(blankContentOf(task))) }
  }
  const columns = filledColumns(task)
  return {
    original: columns
      .map(([column, title]) => {
        const raw = String(task[column]).trim()
        return `<h2>${escapeHtml(title)}</h2>${MARKUP.test(raw) ? raw : plainParagraphs(raw)}`
      })
      .join('\n'),
    sections: columns.map(([column, title]) => ({ title, body: columnHtml(task[column]) })),
  }
}

/**
 * Moves base64 images into assets of `documentId` (one per distinct image). Returns the HTML with
 * their asset links, the assets to store, and how many images it held.
 */
export const takeImages = (html, documentId) =>
  withBody(html, (body) => {
    const assets = new Map()
    const images = Array.from(body.querySelectorAll('img'))
    for (const image of images) {
      const match = (image.getAttribute('src') ?? '').match(DATA_IMAGE)
      if (!match) continue
      const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
      const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64')
      if (!IMAGE_SIGNATURES[mimeType]?.(bytes) || !bytes.length || bytes.length > ASSET_MAX_BYTES) continue
      const sha256 = sha256Of(bytes)
      if (!assets.has(sha256)) assets.set(sha256, { id: crypto.randomUUID(), mimeType, bytes, sha256 })
      image.setAttribute('src', assetUrl(documentId, assets.get(sha256).id))
    }
    return { html: body.innerHTML, assets: [...assets.values()], imageCount: images.length }
  })

export const countImages = (json) => (json.type === 'image' ? 1 : 0) + (json.content ?? []).reduce((total, child) => total + countImages(child), 0)
const squash = (text) => String(text).replace(/\s+/g, '')

/**
 * Compares the document's text with the text of the HTML it was converted from, ignoring
 * whitespace. Returns null when they match, else where they first differ.
 */
export const verifyConversion = (sourceHtml, json) => {
  const expected = squash(textOfHtml(sourceHtml))
  const actual = squash(jsonToText(json))
  if (expected === actual) return null
  let at = 0
  while (at < expected.length && expected[at] === actual[at]) at += 1
  return {
    expectedLength: expected.length,
    actualLength: actual.length,
    firstDifferenceAt: at,
    expected: expected.slice(Math.max(0, at - 20), at + 40),
    actual: actual.slice(Math.max(0, at - 20), at + 40),
  }
}

/** Everything the task's live document is created from. Pure: writes nothing. */
export const convertLegacyTaskReport = (task, documentId) => {
  const { original, sections } = legacyReport(task)
  const sourceHtml = sections.map(({ title, body }) => sectionHtml(title, body)).join('')
  const { html, assets, imageCount } = takeImages(sourceHtml, documentId)
  const json = htmlToJson(html)
  const problems = []
  const textDifference = verifyConversion(sourceHtml, json)
  if (textDifference) problems.push({ kind: 'text', ...textDifference })
  const lostImages = imageCount - countImages(json)
  if (lostImages > 0) problems.push({ kind: 'images', lost: lostImages })
  return { original, json, state: jsonToYdocState(json), assets, problems, sectionCount: sections.length }
}

export const problemNote = (problems) =>
  problems.length
    ? `migration_flag: ${problems
        .map((problem) => (problem.kind === 'text' ? 'the converted text differs from the original' : `${problem.lost} image(s) could not be kept`))
        .join('; ')}. The original is this version.`
    : null

/**
 * Creates the live document of one task from its stored report. Returns
 * `{ status: 'created' | 'exists' | 'none', document?, problems? }`; with `apply: false` it
 * converts and checks only ('would create').
 */
export async function migrateTaskReport(taskId, { createdBy = null, apply = true, task: loaded = null } = {}) {
  const task = loaded ?? (await query(`SELECT ${TASK_COLUMNS} FROM assignment_tasks t WHERE t.id=$1`, [taskId])).rows[0]
  if (!task || !hasLegacyContent(task)) return { status: 'none' }
  if (!task.owner_id) return { status: 'none', reason: 'no owner' }
  const documentId = crypto.randomUUID()
  const converted = convertLegacyTaskReport(task, documentId)
  if (!apply) return { status: 'would create', problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }

  // Asset files first (named by content, so a failed run leaves only unreferenced files).
  for (const asset of converted.assets) await writeAssetFile(documentId, asset.bytes)
  const author = createdBy ?? task.owner_id
  return transaction(async (client) => {
    const { document, created } = await insertTaskReportDocument(client, task.id, { id: documentId, createdBy: author, state: converted.state })
    if (!created) return { status: 'exists', document }
    for (const asset of converted.assets) {
      await client.query(
        `INSERT INTO document_assets(id, document_id, storage_key, mime_type, bytes, sha256, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [asset.id, documentId, `documents/${documentId}/${asset.sha256}`, asset.mimeType, asset.bytes.length, asset.sha256, author],
      )
    }
    await client.query(
      `INSERT INTO document_snapshots(document_id, number, reason, ydoc, content_json, html, created_by, template_id, note)
       SELECT s.document_id, 1, 'migration', s.ydoc, s.content_json, $2, $3, NULL, $4 FROM document_state s WHERE s.document_id=$1`,
      [documentId, converted.original, author, problemNote(converted.problems)],
    )
    return { status: 'created', document, problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }
  })
}

/**
 * Every task with report content and no live document. With `apply`, creates their documents;
 * otherwise only converts and checks. Problems are written to `diagnosticsDir`.
 */
export async function runTaskReportMigration({ apply = false, diagnosticsDir = null, now = new Date(), log = () => {} } = {}) {
  const tasks = (
    await query(
      `SELECT ${TASK_COLUMNS} FROM assignment_tasks t
        WHERE NOT EXISTS (SELECT 1 FROM documents d WHERE d.kind='task_report' AND d.entity_type='assignment_task' AND d.entity_id=t.id)
        ORDER BY t.created_at, t.id`,
    )
  ).rows.filter(hasLegacyContent)
  const result = { mode: apply ? 'apply' : 'dry-run', candidates: tasks.length, created: 0, existed: 0, skipped: [], flagged: [], failed: [], assets: 0 }
  for (const task of tasks) {
    try {
      const outcome = await migrateTaskReport(task.id, { apply, task })
      if (outcome.status === 'none') result.skipped.push({ taskId: task.id, title: task.title, reason: outcome.reason ?? 'no content' })
      else if (outcome.status === 'exists') result.existed += 1
      else {
        if (outcome.status === 'created') result.created += 1
        result.assets += outcome.assetCount
        if (outcome.problems.length) result.flagged.push({ taskId: task.id, title: task.title, problems: outcome.problems })
      }
    } catch (error) {
      result.failed.push({ taskId: task.id, title: task.title, error: error.message })
    }
    log(task.id)
  }
  if (diagnosticsDir && (result.flagged.length || result.failed.length || result.skipped.length)) {
    await fs.mkdir(diagnosticsDir, { recursive: true })
    result.diagnosticsFile = path.join(diagnosticsDir, `task-report-migration-${now.toISOString().replace(/[:.]/g, '-')}.json`)
    await fs.writeFile(result.diagnosticsFile, `${JSON.stringify(result, null, 2)}\n`)
  }
  return result
}
