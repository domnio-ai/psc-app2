import fs from 'node:fs/promises'
import {z} from 'zod'
import {authenticate, isManagementRole} from './auth.js'
import {audit} from './audit.js'
import {query, transaction} from './db.js'
import {deleteStoredDocument, resolveDocumentPath, storeDocument, validateDocumentUpload} from './document-storage.js'

// Feature 9: data collection instruments for a research project, with versioned files and
// fieldwork progress. Only a research manager approves an instrument for use, and fieldwork
// needs an approved instrument with a file.
export const INSTRUMENT_UPLOAD_PATH = '/api/research/:id/instruments/:instrumentId/versions'
const fail = (statusCode, message) => Object.assign(new Error(message), {statusCode})
const TYPES = ['Questionnaire', 'Interview guide', 'Focus group guide', 'Observation checklist', 'Data template', 'Other']

const listInstruments = async (projectId) => {
  const instruments = (await query(`SELECT i.*,c.name created_by_name,a.name approved_by_name FROM research_instruments i
    JOIN users c ON c.id=i.created_by LEFT JOIN users a ON a.id=i.approved_by WHERE i.project_id=$1 ORDER BY i.created_at`, [projectId])).rows
  const versions = (await query(`SELECT v.id,v.instrument_id,v.version_number,v.original_name,v.size_bytes,v.change_note,v.created_at,u.name uploaded_by_name
    FROM research_instrument_versions v JOIN users u ON u.id=v.uploaded_by
    WHERE v.instrument_id IN (SELECT id FROM research_instruments WHERE project_id=$1) ORDER BY v.version_number DESC`, [projectId])).rows
  return instruments.map((item) => ({...item, versions: versions.filter((v) => v.instrument_id === item.id)}))
}

export function registerResearchInstrumentRoutes(app, {validate, canAccessResearch, canEditResearch, canManageResearch}) {
  const canManage = async (user, projectId) => ['System Admin', 'Director'].includes(user.role) || (isManagementRole(user.role) && await canManageResearch(user, projectId))

  app.get('/api/research/:id/instruments', authenticate, async (req, res, next) => {
    try {
      if (!(await canAccessResearch(req.user, req.params.id))) return res.status(403).json({error: 'You cannot open this research project.'})
      res.json({
        canEdit: Boolean(await canEditResearch(req.user, req.params.id)),
        canApprove: Boolean(await canManage(req.user, req.params.id)),
        instruments: await listInstruments(req.params.id),
      })
    } catch (error) { next(error) }
  })

  app.post('/api/research/:id/instruments', authenticate, validate(z.object({
    title: z.string().trim().min(3).max(240),
    instrumentType: z.enum(TYPES).default('Questionnaire'),
    targetResponses: z.number().int().min(1).max(1000000).nullable().default(null),
    notes: z.string().trim().max(4000).default(''),
  })), async (req, res, next) => {
    try {
      if (!(await canEditResearch(req.user, req.params.id))) return res.status(403).json({error: 'Only the research team or a research manager can add instruments.'})
      const v = req.validated
      await transaction(async (client) => {
        const created = (await client.query(`INSERT INTO research_instruments(project_id,title,instrument_type,target_responses,notes,created_by)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [req.params.id, v.title, v.instrumentType, v.targetResponses, v.notes, req.user.id])).rows[0]
        await client.query('INSERT INTO research_activity(project_id,user_id,action,details) VALUES($1,$2,$3,$4)', [req.params.id, req.user.id, 'INSTRUMENT_ADDED', JSON.stringify({instrumentId: created.id, title: v.title})])
        await audit(client, req.user.id, 'RESEARCH_INSTRUMENT_ADDED', 'research_project', req.params.id, {instrumentId: created.id})
      })
      res.status(201).json({instruments: await listInstruments(req.params.id)})
    } catch (error) { next(error) }
  })

  app.patch('/api/research/:id/instruments/:instrumentId', authenticate, validate(z.object({
    status: z.enum(['Draft', 'Approved for use', 'In the field', 'Closed']).optional(),
    collectedResponses: z.number().int().min(0).max(1000000).optional(),
    targetResponses: z.number().int().min(1).max(1000000).nullable().optional(),
    notes: z.string().trim().max(4000).optional(),
  })), async (req, res, next) => {
    try {
      if (!(await canEditResearch(req.user, req.params.id))) return res.status(403).json({error: 'Only the research team or a research manager can update instruments.'})
      const v = req.validated
      await transaction(async (client) => {
        const current = (await client.query('SELECT * FROM research_instruments WHERE id=$1 AND project_id=$2 FOR UPDATE', [req.params.instrumentId, req.params.id])).rows[0]
        if (!current) throw fail(404, 'Instrument not found.')
        if (v.status && v.status !== current.status) {
          if (v.status === 'Approved for use' && !(await canManage(req.user, req.params.id))) throw fail(403, 'Only a research manager can approve an instrument for use.')
          const hasFile = (await client.query('SELECT 1 FROM research_instrument_versions WHERE instrument_id=$1 LIMIT 1', [current.id])).rowCount
          if (v.status === 'Approved for use' && !hasFile) throw fail(409, 'Upload the instrument file before it is approved.')
          if (v.status === 'In the field' && !['Approved for use', 'In the field', 'Closed'].includes(current.status)) throw fail(409, 'An instrument goes into the field only after it is approved for use.')
        }
        await client.query(`UPDATE research_instruments SET
            status=COALESCE($3,status),
            collected_responses=COALESCE($4,collected_responses),
            target_responses=CASE WHEN $5::boolean THEN $6 ELSE target_responses END,
            notes=COALESCE($7,notes),
            approved_by=CASE WHEN $3='Approved for use' AND status<>'Approved for use' THEN $8::uuid ELSE approved_by END,
            approved_at=CASE WHEN $3='Approved for use' AND status<>'Approved for use' THEN NOW() ELSE approved_at END,
            updated_at=NOW()
          WHERE id=$1 AND project_id=$2`,
        [current.id, req.params.id, v.status ?? null, v.collectedResponses ?? null, v.targetResponses !== undefined, v.targetResponses ?? null, v.notes ?? null, req.user.id])
        if (v.status && v.status !== current.status) {
          await client.query('INSERT INTO research_activity(project_id,user_id,action,details) VALUES($1,$2,$3,$4)', [req.params.id, req.user.id, 'INSTRUMENT_STATUS_CHANGED', JSON.stringify({instrumentId: current.id, from: current.status, to: v.status})])
        }
        await audit(client, req.user.id, 'RESEARCH_INSTRUMENT_UPDATED', 'research_project', req.params.id, {instrumentId: current.id, fields: Object.keys(v)})
      })
      res.json({instruments: await listInstruments(req.params.id)})
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({error: error.message})
      next(error)
    }
  })

  // Raw upload: authentication runs before the body is buffered (protected-upload-body.js).
  app.post(INSTRUMENT_UPLOAD_PATH, async (req, res, next) => {
    let stored = null
    try {
      if (!(await canEditResearch(req.user, req.params.id))) return res.status(403).json({error: 'Only the research team or a research manager can upload instrument files.'})
      const instrument = (await query('SELECT id,status FROM research_instruments WHERE id=$1 AND project_id=$2', [req.params.instrumentId, req.params.id])).rows[0]
      if (!instrument) return res.status(404).json({error: 'Instrument not found.'})
      if (['In the field', 'Closed'].includes(instrument.status)) return res.status(409).json({error: 'This instrument is already in use. Close it and add a new instrument for a revised version.'})
      const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'instrument'))
      const meta = validateDocumentUpload(req.body, fileName, req.headers['x-file-type'])
      stored = await storeDocument(req.body, meta.extension)
      const note = decodeURIComponent(String(req.headers['x-change-note'] || '')).slice(0, 1000)
      await transaction(async (client) => {
        await client.query('SELECT id FROM research_instruments WHERE id=$1 FOR UPDATE', [instrument.id])
        const next = Number((await client.query('SELECT COALESCE(MAX(version_number),0)+1 n FROM research_instrument_versions WHERE instrument_id=$1', [instrument.id])).rows[0].n)
        await client.query(`INSERT INTO research_instrument_versions(instrument_id,version_number,original_name,storage_path,mime_type,size_bytes,sha256,change_note,uploaded_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [instrument.id, next, meta.originalName, stored.storagePath, meta.mimeType, stored.sizeBytes, meta.sha256, note, req.user.id])
        // A new file after approval needs approving again.
        if (instrument.status === 'Approved for use') await client.query("UPDATE research_instruments SET status='Draft',approved_by=NULL,approved_at=NULL,updated_at=NOW() WHERE id=$1", [instrument.id])
        await audit(client, req.user.id, 'RESEARCH_INSTRUMENT_VERSION_UPLOADED', 'research_project', req.params.id, {instrumentId: instrument.id, version: next})
      })
      res.status(201).json({instruments: await listInstruments(req.params.id)})
    } catch (error) {
      if (stored) await deleteStoredDocument(stored.storagePath)
      if (error.status) return res.status(error.status).json({error: error.message})
      next(error)
    }
  })

  app.get('/api/research/:id/instruments/:instrumentId/versions/:versionId/download', authenticate, async (req, res, next) => {
    try {
      if (!(await canAccessResearch(req.user, req.params.id))) return res.status(403).json({error: 'You cannot open this research project.'})
      const version = (await query(`SELECT v.* FROM research_instrument_versions v JOIN research_instruments i ON i.id=v.instrument_id
        WHERE v.id=$1 AND i.id=$2 AND i.project_id=$3`, [req.params.versionId, req.params.instrumentId, req.params.id])).rows[0]
      if (!version) return res.status(404).json({error: 'File not found.'})
      const bytes = await fs.readFile(resolveDocumentPath(version.storage_path))
      res.setHeader('Content-Type', version.mime_type)
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(version.original_name)}`)
      res.send(bytes)
    } catch (error) { next(error) }
  })
}
