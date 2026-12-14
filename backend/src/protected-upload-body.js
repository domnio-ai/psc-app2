export const protectedRawUploadPaths = Object.freeze([
  '/api/assignments/:id/attachments',
  '/api/messages/conversations/:id/attachments',
  '/api/knowledge',
  '/api/knowledge/:id/versions',
  '/api/research-imports',
  '/api/documents',
  '/api/assignment-reports/:id/import',
  '/api/meetings/:id/transcription/audio',
  '/api/meetings/:id/attachments',
  '/api/report-import/docx',
  '/api/research/:id/instruments/:instrumentId/versions',
])

export function installProtectedRawUploadHandling(app, { authenticate, parser, parserByPath = {} }) {
  // Run every authentication gate before any raw parser can buffer an upload.
  for (const routePath of protectedRawUploadPaths) app.use(routePath, authenticate)
  for (const routePath of protectedRawUploadPaths) app.use(routePath, parserByPath[routePath] || parser)
}
