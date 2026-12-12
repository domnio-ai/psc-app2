// Runs resetLiveDocument in its own process, as the API process would (live-collab test).
// Usage: node live-reset-child.js <documentId> <state as base64> [editorUserId]
// DATABASE_URL and JWT_SECRET come from the environment.
const [documentId, stateBase64, editorUserId] = process.argv.slice(2)
const { db } = await import('../../src/db.js')
const { resetLiveDocument } = await import('../../src/live-documents/document-service.js')
try {
  await resetLiveDocument(documentId, new Uint8Array(Buffer.from(stateBase64, 'base64')), editorUserId || null)
} finally {
  await db.end()
}
