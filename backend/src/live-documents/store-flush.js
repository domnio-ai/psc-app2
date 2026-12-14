// Asking the collab process to store a document now. The collab server stores edits on a
// debounce (2 s, at most 10 s), so document_state can trail what editors see as "Saved".
// Anything that copies document_state (snapshots: template change, manual version, restore,
// submit) first asks for a flush, so the copy holds every edit the server has received.
//
// Over PostgreSQL notifications: `document_flush` (payload `<documentId>:<requestId>`), answered
// on `document_flushed` (`<documentId>:<requestId>:ok|failed`).
import crypto from 'node:crypto'
import pg from 'pg'
import { config } from '../config.js'
import { query } from '../db.js'

export const FLUSH_CHANNEL = 'document_flush'
export const FLUSHED_CHANNEL = 'document_flushed'
/** application_name of the collab server's LISTEN connection (collab.js). */
export const COLLAB_LISTEN_APPLICATION_NAME = 'app2-collab-listen'
const FLUSH_APPLICATION_NAME = 'app2-store-flush'
const FLUSH_TIMEOUT_MS = 5000

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const notSaved = () =>
  httpError(503, 'The latest changes to this report could not be saved just now. Try again in a moment.')

/** How many collab servers listen on this database (none: no document is held in memory). */
const collabListeners = async () =>
  Number(
    (
      await query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1', [
        COLLAB_LISTEN_APPLICATION_NAME,
      ])
    ).rows[0].n,
  )

/**
 * Resolves once the collab server has stored every edit it holds for the document (at once when
 * no collab server is running). Throws a 503 when the store failed or no answer came in time:
 * a snapshot taken then could miss edits the editors already see as saved.
 */
export async function flushLiveDocument(documentId, { timeoutMs = FLUSH_TIMEOUT_MS } = {}) {
  // Every collab server answers (one that does not hold the document answers ok at once), so
  // wait for all of them: the first answer may come from one without the document.
  const listeners = await collabListeners()
  if (!listeners) return
  const id = String(documentId).toLowerCase()
  const requestId = crypto.randomUUID()
  const client = new pg.Client({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: true } : false,
    application_name: FLUSH_APPLICATION_NAME,
  })
  let settle
  let answered = 0
  const answer = new Promise((resolve) => (settle = resolve))
  const timer = setTimeout(() => settle('timeout'), timeoutMs)
  client.on('error', () => settle('failed'))
  client.on('notification', (message) => {
    if (message.channel !== FLUSHED_CHANNEL) return
    const [documentPart, requestPart, result] = String(message.payload ?? '').split(':')
    if (documentPart !== id || requestPart !== requestId) return
    if (result !== 'ok') settle('failed')
    else if (++answered >= listeners) settle('ok')
  })
  try {
    try {
      await client.connect()
      // LISTEN before NOTIFY, so the answer cannot arrive before we listen for it.
      await client.query(`LISTEN ${FLUSHED_CHANNEL}`)
      await client.query('SELECT pg_notify($1, $2)', [FLUSH_CHANNEL, `${id}:${requestId}`])
    } catch {
      throw notSaved()
    }
    if ((await answer) !== 'ok') throw notSaved()
  } finally {
    clearTimeout(timer)
    await client.end().catch(() => {})
  }
}
