import mammoth from 'mammoth'
import sanitizeHtml from 'sanitize-html'

// Convert an uploaded Word (.docx) file into clean report HTML for the section editors.
// Authentication runs before the raw body is buffered (see protected-upload-body.js).
export const REPORT_IMPORT_DOCX_PATH = '/api/report-import/docx'
const DOCX_MAX_BYTES = 15 * 1024 * 1024

export function cleanImportedReportHtml(html) {
  return sanitizeHtml(html || '', {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'ol', 'ul', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'a', 'img'],
    allowedAttributes: { a: ['href', 'title'], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'], img: ['src', 'alt'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['data'] },
    // Keep embedded pictures only when they are ordinary raster images.
    exclusiveFilter: (frame) => frame.tag === 'img' && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(frame.attribs.src || ''),
  })
}

export function registerReportImportRoutes(app) {
  app.post(REPORT_IMPORT_DOCX_PATH, async (req, res, next) => {
    try {
      const bytes = Buffer.isBuffer(req.body) ? req.body : null
      if (!bytes?.length) return res.status(400).json({ error: 'Choose a Word (.docx) file to import.' })
      if (bytes.length > DOCX_MAX_BYTES) return res.status(413).json({ error: 'This Word file is larger than 15 MB. Split it or remove large images, then import again.' })
      // A .docx file is a ZIP package; anything else (including old binary .doc) is refused clearly.
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return res.status(415).json({ error: 'This is not a Word .docx file. In Word, use File › Save As › Word Document (.docx), then import it.' })
      const converted = await mammoth.convertToHtml({ buffer: bytes })
      const html = cleanImportedReportHtml(converted.value)
      if (!html.replace(/<[^>]+>/g, '').trim()) return res.status(422).json({ error: 'No readable text was found in this Word file.' })
      res.json({ html, warnings: (converted.messages || []).filter((m) => m.type === 'warning').length })
    } catch (error) {
      if (/end of central directory|zip/i.test(String(error?.message))) return res.status(415).json({ error: 'This Word file could not be opened. It may be damaged or password-protected.' })
      next(error)
    }
  })
}
