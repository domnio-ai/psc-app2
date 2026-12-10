// Research reports written before live documents (spec 7.8): the project's stored report sections
// (research_report_sections, in section_order) become its live document, converted as assignment
// reports are. Each section keeps its id as the live section id, so section owners and the submit
// write-back follow it; a `migration` snapshot keeps the original stored HTML.
import crypto from 'node:crypto'
import { query, transaction } from '../db.js'
import { writeAssetFile } from './assets.js'
import { convertAssignmentReport } from './assignment-report-migration.js'
import { RESEARCH_REPORT, insertResearchReportDocument } from './document-service.js'
import { problemNote } from './task-report-migration.js'

// The sections a research report starts with when none are stored (as GET /api/research/:id/report).
const DEFAULT_SECTIONS = [
  ['executive-summary', 'Executive Summary'], ['introduction', 'Introduction'], ['background', 'Background'],
  ['research-question', 'Research Question'], ['objectives', 'Objectives'], ['methodology', 'Methodology'],
  ['findings', 'Findings'], ['discussion-analysis', 'Discussion and Analysis'], ['conclusions', 'Conclusions'],
  ['recommendations', 'Recommendations'], ['references', 'References'], ['appendices', 'Appendices'],
].map(([key, title]) => ({ key, title }))

const loadSections = async (projectId, run = query) =>
  (
    await run(
      'SELECT id, section_key, title, content FROM research_report_sections WHERE project_id=$1 ORDER BY section_order, id',
      [projectId],
    )
  ).rows

/**
 * Creates the live document of one research report from its stored sections. Returns
 * `{ status: 'created' | 'exists' | 'would create' | 'none', document?, problems? }`; with
 * `apply: false` it converts and checks only. Running it again changes nothing.
 */
export async function migrateResearchReport(projectId, { createdBy = null, apply = true } = {}) {
  const project = (await query('SELECT id, lead_id FROM research_projects WHERE id=$1', [projectId])).rows[0]
  if (!project) return { status: 'none' }
  const existing = (
    await query('SELECT * FROM documents WHERE kind=$1 AND entity_type=$2 AND entity_id=$3', [RESEARCH_REPORT.kind, RESEARCH_REPORT.entityType, project.id])
  ).rows[0]
  if (existing) return { status: 'exists', document: existing }
  const documentId = crypto.randomUUID()
  const converted = convertAssignmentReport(await loadSections(project.id), documentId, DEFAULT_SECTIONS)
  if (!apply) return { status: 'would create', problems: converted.problems, sectionCount: converted.sectionCount, assetCount: converted.assets.length }

  for (const asset of converted.assets) await writeAssetFile(documentId, asset.bytes)
  const author = createdBy ?? project.lead_id
  return transaction(async (client) => {
    const { document, created } = await insertResearchReportDocument(client, project.id, { id: documentId, createdBy: author, state: converted.state })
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

/** Every research project with no live report document. With `apply`, creates them; otherwise converts and checks only. */
export async function runResearchReportMigration({ apply = false, log = () => {} } = {}) {
  const projects = (
    await query(
      `SELECT p.id, p.title FROM research_projects p
        WHERE EXISTS (SELECT 1 FROM research_report_sections s WHERE s.project_id=p.id)
          AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.kind='research_report' AND x.entity_type='research_project' AND x.entity_id=p.id)
        ORDER BY p.created_at, p.id`,
    )
  ).rows
  const result = { mode: apply ? 'apply' : 'dry-run', candidates: projects.length, created: 0, existed: 0, flagged: [], failed: [], assets: 0 }
  for (const project of projects) {
    try {
      const outcome = await migrateResearchReport(project.id, { apply })
      if (outcome.status === 'exists') result.existed += 1
      else if (outcome.status !== 'none') {
        if (outcome.status === 'created') result.created += 1
        result.assets += outcome.assetCount
        if (outcome.problems.length) result.flagged.push({ projectId: project.id, title: project.title, problems: outcome.problems })
      }
    } catch (error) {
      result.failed.push({ projectId: project.id, title: project.title, error: error.message })
    }
    log(project.id)
  }
  return result
}

const SECTION_TITLE_MAX = 250

/**
 * Writes the live document's sections back into research_report_sections, in the caller's
 * transaction, so the version snapshot, reviewer, export and repository copy see what was
 * submitted. Matching, adding and removing work as for assignment reports.
 */
export async function writeResearchSectionsBack(client, projectId, html, userId) {
  const { reportSectionsOfHtml } = await import('./export.js')
  const live = reportSectionsOfHtml(html)
  const stored = (await client.query('SELECT id, section_key FROM research_report_sections WHERE project_id=$1 FOR UPDATE', [projectId])).rows
  const storedIds = new Set(stored.map((row) => row.id))
  const usedKeys = new Set()
  const keyFor = (section) => {
    const own = stored.find((row) => row.id === section.sectionId)?.section_key
    const candidates = [own, section.templateKey, `live-${String(section.sectionId || crypto.randomUUID()).slice(0, 8)}`, `live-${crypto.randomUUID()}`]
    const key = candidates.find((candidate) => candidate && !usedKeys.has(candidate))
    usedKeys.add(key)
    return key
  }
  const rows = live.map((section, index) => ({
    id: section.sectionId && storedIds.has(section.sectionId) ? section.sectionId : null,
    key: keyFor(section),
    title: (section.title || 'Untitled section').slice(0, SECTION_TITLE_MAX),
    order: index + 1,
    content: section.content,
  }))
  const kept = rows.filter((row) => row.id).map((row) => row.id)
  await client.query(`UPDATE research_report_sections SET section_key='~' || id::text WHERE project_id=$1`, [projectId])
  await client.query('DELETE FROM research_report_sections WHERE project_id=$1 AND NOT (id = ANY($2::uuid[]))', [projectId, kept])
  for (const row of rows) {
    if (row.id) {
      await client.query(
        `UPDATE research_report_sections SET section_key=$3, title=$4, section_order=$5, content=$6, updated_by=$7, updated_at=NOW()
          WHERE id=$1 AND project_id=$2`,
        [row.id, projectId, row.key, row.title, row.order, row.content, userId],
      )
    } else {
      await client.query(
        `INSERT INTO research_report_sections(project_id, section_key, title, section_order, content, status, updated_by)
         VALUES ($1, $2, $3, $4, $5, 'In Progress', $6)`,
        [projectId, row.key, row.title, row.order, row.content, userId],
      )
    }
  }
  return rows
}
