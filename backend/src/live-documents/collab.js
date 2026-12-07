// The collab sync service: a Hocuspocus server that syncs live report documents between
// editors, enforces who may edit or read them, and stores them through the document service.
//
// Provider document name: `document:<documents.id>`. Tokens are the app's session JWTs.
import { Database } from '@hocuspocus/extension-database'
import { Server } from '@hocuspocus/server'
import pg from 'pg'
import { userForToken } from '../auth.js'
import { config } from '../config.js'
import { query } from '../db.js'
import { documentAccess, overwriteDocumentState, storeDocumentState } from './document-service.js'

const STATUS_CHANNEL = 'document_status'
const LISTEN_APPLICATION_NAME = 'app2-collab-listen'
const LISTEN_RETRY_MIN_MS = 250
const LISTEN_RETRY_MAX_MS = 10000
const UNLOAD_TIMEOUT_MS = 15000
const UNLOAD_POLL_MS = 20
const DOCUMENT_NAME = /^document:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

// Close codes. The provider reconnects after its socket closes, which runs onAuthenticate
// again: that is how a client learns it is now read-only, or loads a replaced document.
const FORBIDDEN = { code: 4403, reason: 'Forbidden' }
const RESET = { code: 4205, reason: 'Reset Connection' }

// Thrown to refuse a connection. Hocuspocus answers with permission-denied; an object without
// `message` is not logged, so refused connections do not flood the log.
const refusal = () => ({ reason: 'permission-denied' })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const collabDocumentName = (documentId) => `document:${String(documentId).toLowerCase()}`
const documentIdOf = (documentName) => DOCUMENT_NAME.exec(documentName ?? '')?.[1]?.toLowerCase() ?? null

/** The current user row behind a connection, or null when they may no longer use the app. */
const currentUser = async (userId) => {
  const user = (await query('SELECT id, name, role, must_change_password FROM users WHERE id=$1 AND active=TRUE', [userId])).rows[0]
  return user && !user.must_change_password ? user : null
}

/** Ends this document's connection: at once on the server, then the socket so the provider reconnects. */
const closeConnection = (connection, event) => {
  connection.close(event)
  try {
    connection.webSocket.close(event.code, event.reason)
  } catch (error) {
    console.error('Could not close a collab socket:', error)
  }
}

/**
 * LISTENs on `document_status` on its own connection, reconnecting with backoff when the
 * connection drops. After a reconnect `onResync` runs, as notifications may have been missed.
 */
const createStatusListener = ({ onStatus, onResync }) => {
  let client = null
  let stopped = false
  let retryTimer = null
  let failures = 0
  let connectedBefore = false

  const scheduleRetry = () => {
    if (stopped || retryTimer) return
    const delay = Math.min(LISTEN_RETRY_MAX_MS, LISTEN_RETRY_MIN_MS * 2 ** failures)
    failures += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      connect()
    }, delay)
  }

  const connect = async () => {
    const next = new pg.Client({
      connectionString: config.databaseUrl,
      ssl: config.databaseSsl ? { rejectUnauthorized: true } : false,
      application_name: LISTEN_APPLICATION_NAME,
    })
    let lost = false
    const onLost = () => {
      if (lost) return
      lost = true
      if (client === next) client = null
      next.end().catch(() => {})
      scheduleRetry()
    }
    next.on('error', (error) => {
      if (!stopped) console.error(`Collab ${STATUS_CHANNEL} listener connection failed: ${error.message}`)
      onLost()
    })
    next.on('end', onLost)
    next.on('notification', (message) => {
      if (message.channel === STATUS_CHANNEL && message.payload) onStatus(message.payload)
    })
    try {
      await next.connect()
      await next.query(`LISTEN ${STATUS_CHANNEL}`)
    } catch (error) {
      if (!stopped) console.error(`Collab ${STATUS_CHANNEL} listener could not connect: ${error.message}`)
      onLost()
      return
    }
    if (stopped || lost) {
      await next.end().catch(() => {})
      return
    }
    client = next
    failures = 0
    if (connectedBefore) onResync()
    connectedBefore = true
  }

  return {
    start: () => connect(),
    async stop() {
      stopped = true
      clearTimeout(retryTimer)
      retryTimer = null
      const current = client
      client = null
      await current?.end().catch(() => {})
    },
  }
}

// Per-server state that replaceDocumentState needs.
const serverState = new WeakMap()

/**
 * Creates the collab server (not yet listening: call `listen()`). `server.hocuspocus` is the
 * Hocuspocus instance; `server.destroy()` closes connections, stores pending edits and stops
 * the status listener.
 */
export function createCollabServer({ port, debounce = 2000, maxDebounce = 10000 } = {}) {
  // Users whose changes reached each document since its last store, for the edit log.
  const editors = new Map()
  // Documents being replaced (name → promise): new connections to them wait.
  const replacements = new Map()
  // Bumped on every status notification, so a connection that authenticated while one
  // arrived is checked again once it is set up.
  let statusEpoch = 0
  let hocuspocus

  const reevaluateConnection = async (connection, documentId) => {
    const userId = connection.context?.user?.id
    const user = userId ? await currentUser(userId) : null
    const access = user ? await documentAccess(user, documentId) : 'none'
    const readOnly = access !== 'edit'
    if (access !== 'none' && readOnly === connection.readOnly) return
    // Takes effect for the next message at once; closing makes the provider re-authenticate.
    connection.readOnly = readOnly
    closeConnection(connection, FORBIDDEN)
  }

  const reevaluateDocument = async (documentId) => {
    const document = hocuspocus.documents.get(collabDocumentName(documentId))
    if (!document) return
    await Promise.all(
      document.getConnections().map((connection) =>
        reevaluateConnection(connection, documentId).catch((error) => {
          console.error(`Could not re-check access to document ${documentId}; closing the connection.`, error)
          connection.readOnly = true
          closeConnection(connection, FORBIDDEN)
        }),
      ),
    )
  }

  const listener = createStatusListener({
    onStatus: (payload) => {
      statusEpoch += 1
      const documentId = documentIdOf(`document:${payload}`)
      if (documentId) reevaluateDocument(documentId)
    },
    onResync: () => {
      statusEpoch += 1
      for (const name of hocuspocus.documents.keys()) {
        const documentId = documentIdOf(name)
        if (documentId) reevaluateDocument(documentId)
      }
    },
  })

  const database = new Database({
    async fetch({ documentName }) {
      const row = (await query('SELECT ydoc FROM document_state WHERE document_id=$1', [documentIdOf(documentName)])).rows[0]
      return row ? new Uint8Array(row.ydoc) : null
    },
    async store({ documentName, state }) {
      const userIds = [...(editors.get(documentName) ?? [])]
      editors.delete(documentName)
      try {
        await storeDocumentState(documentIdOf(documentName), state, userIds)
      } catch (error) {
        const pending = editors.get(documentName) ?? new Set()
        for (const id of userIds) pending.add(id)
        editors.set(documentName, pending)
        throw error
      }
    },
  })

  const server = new Server({
    port,
    debounce,
    maxDebounce,
    quiet: true,
    stopOnSignals: false,
    extensions: [database],

    async onAuthenticate({ token, documentName, connectionConfig }) {
      await replacements.get(documentName)
      const epoch = statusEpoch
      const documentId = documentIdOf(documentName)
      if (!documentId || typeof token !== 'string' || !token) throw refusal()
      let user = null
      try {
        user = await userForToken(token)
      } catch {
        // An invalid or expired token.
      }
      if (!user || user.must_change_password) throw refusal()
      const access = await documentAccess(user, documentId)
      if (access === 'none') throw refusal()
      connectionConfig.readOnly = access !== 'edit'
      return { user: { id: user.id, name: user.name }, statusEpoch: epoch }
    },

    async connected({ documentName, context, connection }) {
      if (context.statusEpoch === statusEpoch) return
      await reevaluateConnection(connection, documentIdOf(documentName))
    },

    async onChange({ documentName, context }) {
      const userId = context?.user?.id
      if (!userId) return
      if (!editors.has(documentName)) editors.set(documentName, new Set())
      editors.get(documentName).add(userId)
    },

    async afterUnloadDocument({ documentName }) {
      editors.delete(documentName)
    },

    async onListen() {
      await listener.start()
    },

    async onDestroy() {
      await listener.stop()
    },
  })
  hocuspocus = server.hocuspocus
  serverState.set(server, { replacements })
  return server
}

/**
 * Closes every connection to the document, stores what it holds, and waits until it is out of
 * memory.
 */
const unloadDocument = async (hocuspocus, name) => {
  const deadline = Date.now() + UNLOAD_TIMEOUT_MS
  while (hocuspocus.documents.has(name) || hocuspocus.loadingDocuments.has(name)) {
    if (Date.now() > deadline) throw new Error(`Collab document ${name} did not unload in time.`)
    await hocuspocus.loadingDocuments.get(name)?.catch(() => {})
    const document = hocuspocus.documents.get(name)
    if (document) {
      for (const connection of document.getConnections()) closeConnection(connection, RESET)
      const storeId = `onStoreDocument-${name}`
      // Store pending edits now: once stored, the replacement deletes them too (see below).
      if (hocuspocus.debouncer.isDebounced(storeId)) hocuspocus.debouncer.executeNow(storeId)
      else hocuspocus.unloadDocument(document)
    }
    await sleep(UNLOAD_POLL_MS)
  }
}

/**
 * Replaces a document's content wholesale (snapshot restore, template change). Stores are a
 * CRDT union, so the in-memory document would merge old text back into the replacement: this
 * closes every connection to `document:<id>`, stores and unloads the in-memory document, then
 * overwrites document_state (overwriteDocumentState: no merge). New connections wait meanwhile;
 * reconnecting providers load the replacement.
 *
 * The replacement is written as a successor of the stored state (it deletes everything stored),
 * so a client's copy of the old state cannot bring old text back when it reconnects. Pending
 * edits are stored before the overwrite for the same reason. Only edits the server never
 * received, such as a client's unsynced offline edits, are merged back when that client
 * reconnects; that is accepted.
 */
export async function replaceDocumentState(server, documentId, ydocState, editorUserId = null) {
  const state = serverState.get(server)
  if (!state) throw new Error('Not a collab server.')
  const name = collabDocumentName(documentId)
  // One replacement of a document at a time.
  while (state.replacements.has(name)) await state.replacements.get(name)
  let release
  state.replacements.set(name, new Promise((resolve) => (release = resolve)))
  try {
    await unloadDocument(server.hocuspocus, name)
    await overwriteDocumentState(documentId, ydocState, editorUserId)
  } finally {
    state.replacements.delete(name)
    release()
  }
}
