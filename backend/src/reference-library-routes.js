import {z} from 'zod'
import {authenticate} from './auth.js'
import {audit} from './audit.js'
import {query} from './db.js'
import {REPORT_COMMENT_AREAS, reportRecordAccess} from './report-comments.js'

// Feature 8: a reusable reference library for the whole department, and the references each
// report cites. The editor inserts "(Author, Year)" citations and a formatted bibliography.
const referenceSchema = z.object({
  sourceType: z.enum(['Report', 'Article', 'Book', 'Legislation', 'Policy', 'Website', 'Dataset', 'Other']).default('Report'),
  title: z.string().trim().min(2).max(400),
  author: z.string().trim().max(300).default(''),
  publicationYear: z.number().int().min(1800).max(2100).nullable().default(null),
  publisher: z.string().trim().max(300).default(''),
  url: z.string().trim().max(600).refine((value) => !value || /^https?:\/\//i.test(value), 'Links must start with http:// or https://').default(''),
  identifier: z.string().trim().max(200).default(''),
  notes: z.string().trim().max(2000).default(''),
})
const columns = 'r.id,r.source_type,r.title,r.author,r.publication_year,r.publisher,r.url,r.identifier,r.notes,r.created_at,u.name created_by_name'

export function registerReferenceLibraryRoutes(app, {validate, loadGeneratedDocumentAccess, canAccessResearch}) {
  app.get('/api/references', authenticate, async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase()
      const rows = (await query(`SELECT ${columns},(SELECT COUNT(*)::int FROM report_citations c WHERE c.reference_id=r.id) cited_in
        FROM reference_library r JOIN users u ON u.id=r.created_by
        WHERE $1='' OR lower(r.title) LIKE '%'||$1||'%' OR lower(r.author) LIKE '%'||$1||'%' OR lower(r.publisher) LIKE '%'||$1||'%'
        ORDER BY r.updated_at DESC LIMIT 200`, [q])).rows
      res.json(rows)
    } catch (error) { next(error) }
  })

  app.post('/api/references', authenticate, validate(referenceSchema), async (req, res, next) => {
    try {
      const v = req.validated
      // Avoid duplicates: the same title and author returns the existing entry.
      const existing = (await query(`SELECT ${columns} FROM reference_library r JOIN users u ON u.id=r.created_by WHERE lower(r.title)=lower($1) AND lower(r.author)=lower($2) LIMIT 1`, [v.title, v.author])).rows[0]
      if (existing) return res.json({...existing, duplicate: true})
      const created = (await query(`INSERT INTO reference_library(source_type,title,author,publication_year,publisher,url,identifier,notes,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [v.sourceType, v.title, v.author, v.publicationYear, v.publisher, v.url, v.identifier, v.notes, req.user.id])).rows[0]
      await audit({query}, req.user.id, 'REFERENCE_ADDED', 'reference', created.id, {title: v.title})
      res.status(201).json((await query(`SELECT ${columns} FROM reference_library r JOIN users u ON u.id=r.created_by WHERE r.id=$1`, [created.id])).rows[0])
    } catch (error) { next(error) }
  })

  app.patch('/api/references/:id', authenticate, validate(referenceSchema), async (req, res, next) => {
    try {
      const v = req.validated
      const updated = (await query(`UPDATE reference_library SET source_type=$2,title=$3,author=$4,publication_year=$5,publisher=$6,url=$7,identifier=$8,notes=$9,updated_at=NOW()
        WHERE id=$1 RETURNING id`, [req.params.id, v.sourceType, v.title, v.author, v.publicationYear, v.publisher, v.url, v.identifier, v.notes])).rows[0]
      if (!updated) return res.status(404).json({error: 'Reference not found.'})
      await audit({query}, req.user.id, 'REFERENCE_UPDATED', 'reference', req.params.id, {title: v.title})
      res.json((await query(`SELECT ${columns} FROM reference_library r JOIN users u ON u.id=r.created_by WHERE r.id=$1`, [req.params.id])).rows[0])
    } catch (error) { next(error) }
  })

  const guard = async (req, res) => {
    const {area, id} = req.params
    if (!REPORT_COMMENT_AREAS.includes(area)) { res.status(404).json({error: 'Unknown report type.'}); return false }
    const access = await reportRecordAccess(req.user, area, id, {loadGeneratedDocumentAccess, canAccessResearch})
    if (!access.found) { res.status(404).json({error: 'Report not found.'}); return false }
    if (!access.allowed) { res.status(403).json({error: 'You cannot open this report.'}); return false }
    return true
  }
  const cited = async (area, id) => (await query(`SELECT ${columns} FROM report_citations c JOIN reference_library r ON r.id=c.reference_id
    JOIN users u ON u.id=r.created_by WHERE c.area=$1 AND c.record_id=$2 ORDER BY lower(COALESCE(NULLIF(r.author,''),r.title)),r.publication_year`, [area, id])).rows

  app.get('/api/report-citations/:area/:id', authenticate, async (req, res, next) => {
    try {
      if (!(await guard(req, res))) return
      res.json(await cited(req.params.area, req.params.id))
    } catch (error) { next(error) }
  })

  app.post('/api/report-citations/:area/:id', authenticate, validate(z.object({referenceId: z.string().uuid()})), async (req, res, next) => {
    try {
      if (!(await guard(req, res))) return
      const ref = (await query('SELECT id FROM reference_library WHERE id=$1', [req.validated.referenceId])).rows[0]
      if (!ref) return res.status(404).json({error: 'Reference not found.'})
      await query('INSERT INTO report_citations(area,record_id,reference_id,cited_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [req.params.area, req.params.id, ref.id, req.user.id])
      res.status(201).json(await cited(req.params.area, req.params.id))
    } catch (error) { next(error) }
  })

  app.delete('/api/report-citations/:area/:id/:referenceId', authenticate, async (req, res, next) => {
    try {
      if (!(await guard(req, res))) return
      await query('DELETE FROM report_citations WHERE area=$1 AND record_id=$2 AND reference_id=$3', [req.params.area, req.params.id, req.params.referenceId])
      res.json(await cited(req.params.area, req.params.id))
    } catch (error) { next(error) }
  })
}
