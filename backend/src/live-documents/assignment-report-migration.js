// Assignment reports written before live documents (spec 7.8): the report's stored sections
// (generated_document_sections, in section_order) become its live document. Each section keeps
// its id as the live section id, so section owners, comments and the submit write-back follow it.
// Base64 images become document assets; a `migration` snapshot keeps the original stored HTML.
// The converted text is checked against the original (whitespace ignored); a difference, or an
// image the editor cannot hold, is noted on the snapshot; the document is created anyway.
// Used when a report is first opened in the live editor, and by runAssignmentReportMigration.
import crypto from 'node:crypto'
import { query, transaction } from '../db.js'
import { writeAssetFile } from './assets.js'
import { ASSIGNMENT_REPORT, insertAssignmentReportDocument } from './document-service.js'
import { htmlToJson, jsonToYdocState } from './render.js'
import { documentFromTemplate } from './schema/template-mapping.js'
import { columnHtml, countImages, escapeHtml, problemNote, sectionHtml, takeImages, verifyConversion } from './task-report-migration.js'

const loadSections = async (reportId, run = query) =>
  (
    await run(
      'SELECT id, section_key, title, content FROM generated_document_sections WHERE document_id=$1 ORDER BY section_order, id',
      [reportId],
    )
  ).rows

/** Everything the report's live document is created from. Pure: writes nothing. */
export const convertAssignmentReport = (sections, documentId, templateSections = []) => {
  if (!sections.length) {
    const json = documentFromTemplate(templateSections)
    return { original: '', json, state: jsonToYdocState(json), assets: [], problems: [], sectionCount: 0 }
  }
  const original = sections.map((section) => `<h2>${escapeHtml(section.title)}</h2>${String(section.content ?? '')}`).join('\n')
  const sourceHtml = sections.map((section) => sectionHtml(section.title, columnHtml(section.content), section.id)).join('')
  const { html, assets, imageCount } = takeImages(sourceHtml, documentId)
  const json = htmlToJson(html)
  // The template key travels with the section, so a later template change maps it.
  const keys = new Map(sections.map((section) => [section.id, section.section_key]))
  for (const node of json.content ?? []) {
    const key = keys.get(node.attrs?.sectionId)
    if (key && node.attrs) node.attrs.templateKey = key
  }
  const problems = []
  const textDifference = verifyConversion(sourceHtml, json)
  if (textDifference) problems.push({ kind: 'text', ...textDifference })
  const lostImages = imageCount - countImages(json)
  if (lostImages > 0) problems.push({ kind: 'images', lost: lostImages })
  return { original, json, state: jsonToYdocState(json), assets, problems, sectionCount: sections.length }
}

/**
 * Creates the live document of one assignment report from its stored sections. Returns
 * `{ status: 'created' | 'exists' | 'would create', document?, problems? }`; with `apply: false`
 * it converts and checks only. Running it again for a report that has a document changes nothing.
 */
export async function migrateAssignmentReport(reportId, { createdBy = null, apply = true } = {}) {
  const report = (
    await query(
      `SELECT d.id, d.created_by, t.sections AS template_sections
         FROM generated_documents d LEFT JOIN document_templates t ON t.id=d.template_id
        WHERE d.id=$1 AND d.context='Assignment'`,
      [reportId],
    )
  ).rows[0]
  if (!report) return { status: 'none' }
  const existing = (
    await query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [ASSIGNMENT_REPORT.kind, ASSIGNMENT_REPORT.entityType, report.id])
  ).rows[0]
  if (existing) return { status: 'exists', document: existing }
  const documentId = crypto.randomUUID()
  const sections = await loadSections(report.id)
  const converted = convertAssignmentReport(sections, documentId, Array.isArray(report.template_sections) ? report.template_sections : [])
  if (!apply) return { status: 'would create', problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }

  // Asset files first (named by content, so a failed run leaves only unreferenced files).
  for (const asset of converted.assets) await writeAssetFile(documentId, asset.bytes)
  const author = createdBy ?? report.created_by
  return transaction(async (client) => {
    const { document, created } = await insertAssignmentReportDocument(client, report.id, { id: documentId, createdBy: author, state: converted.state })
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
        [documentId, converted.original, author, problemNote(converted.problems)],
      )
    }
    return { status: 'created', document, problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }
  })
}

/** Every assignment report with no live document. With `apply`, creates their documents; otherwise converts and checks only. */
export async function runAssignmentReportMigration({ apply = false, log = () => {} } = {}) {
  const reports = (
    await query(
      `SELECT d.id, d.title FROM generated_documents d
        WHERE d.context='Assignment'
          AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.kind='assignment_report' AND x.entity_type='generated_document' AND x.entity_id=d.id)
        ORDER BY d.created_at, d.id`,
    )
  ).rows
  const result = { mode: apply ? 'apply' : 'dry-run', candidates: reports.length, created: 0, existed: 0, flagged: [], failed: [], assets: 0 }
  for (const report of reports) {
    try {
      const outcome = await migrateAssignmentReport(report.id, { apply })
      if (outcome.status === 'exists') result.existed += 1
      else if (outcome.status !== 'none') {
        if (outcome.status === 'created') result.created += 1
        result.assets += outcome.assetCount
        if (outcome.problems.length) result.flagged.push({ reportId: report.id, title: report.title, problems: outcome.problems })
      }
    } catch (error) {
      result.failed.push({ reportId: report.id, title: report.title, error: error.message })
    }
    log(report.id)
  }
  return result
}

const SECTION_TITLE_MAX = 200
const SECTION_KEY_MAX = 100

/**
 * Writes the live document's sections back into the report's stored sections, in the caller's
 * transaction, so everything that reads generated_document_sections (version record, reviewer,
 * Word and PDF export, repository copy) sees what was submitted. `html` is the document's HTML
 * with its images copied in. A stored section keeps its row (matched by section id); a section
 * added in the live editor gets a new row; a stored section no longer in the document is removed,
 * as a template change does. Returns the sections in order.
 */
export async function writeLiveSectionsBack(client, reportId, html, userId) {
  const { reportSectionsOfHtml } = await import('./export.js')
  const live = reportSectionsOfHtml(html)
  const stored = (await client.query('SELECT id, section_key FROM generated_document_sections WHERE document_id=$1 FOR UPDATE', [reportId])).rows
  const storedIds = new Set(stored.map((row) => row.id))
  const usedKeys = new Set()
  const keyFor = (section) => {
    const own = stored.find((row) => row.id === section.sectionId)?.section_key
    const candidates = [own, section.templateKey, `live-${String(section.sectionId || crypto.randomUUID()).slice(0, 8)}`, `live-${crypto.randomUUID()}`]
    const key = candidates.find((candidate) => candidate && !usedKeys.has(candidate.slice(0, SECTION_KEY_MAX)))
    usedKeys.add(key.slice(0, SECTION_KEY_MAX))
    return key.slice(0, SECTION_KEY_MAX)
  }
  const rows = live.map((section, index) => ({
    id: section.sectionId && storedIds.has(section.sectionId) ? section.sectionId : null,
    key: keyFor(section),
    title: (section.title || 'Untitled section').slice(0, SECTION_TITLE_MAX),
    order: index + 1,
    content: section.content,
  }))
  const kept = rows.filter((row) => row.id).map((row) => row.id)
  // Keys are unique per report: free them before the rows take their final keys.
  await client.query(
    `UPDATE generated_document_sections SET section_key='~' || id::text WHERE document_id=$1`,
    [reportId],
  )
  await client.query('DELETE FROM generated_document_sections WHERE document_id=$1 AND NOT (id = ANY($2::uuid[]))', [reportId, kept])
  for (const row of rows) {
    if (row.id) {
      await client.query(
        `UPDATE generated_document_sections SET section_key=$3, title=$4, section_order=$5, content=$6, updated_by=$7, updated_at=NOW()
          WHERE id=$1 AND document_id=$2`,
        [row.id, reportId, row.key, row.title, row.order, row.content, userId],
      )
    } else {
      await client.query(
        `INSERT INTO generated_document_sections(document_id, section_key, title, section_order, content, completion, section_status, updated_by)
         VALUES ($1, $2, $3, $4, $5, 0, 'In Progress', $6)`,
        [reportId, row.key, row.title, row.order, row.content, userId],
      )
    }
  }
  return rows
}
