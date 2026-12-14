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
import { COLLAB_LISTEN_APPLICATION_NAME, FLUSHED_CHANNEL, FLUSH_CHANNEL } from './store-flush.js'

// A task's lock or owner changed (Task 2 trigger): re-check access.
const STATUS_CHANNEL = 'document_status'
// Another process replaced a document's content (resetLiveDocument): drop it from memory.
const RESET_CHANNEL = 'document_reset'
// The API process found this connection by its name: a flush is only requested while it exists.
const LISTEN_APPLICATION_NAME = COLLAB_LISTEN_APPLICATION_NAME
// Below the API's 5 s wait, so a slow store is answered as failed rather than not at all.
const FLUSH_DEADLINE_MS = 4000
const LISTEN_RETRY_MIN_MS = 250
const LISTEN_RETRY_MAX_MS = 10000
const UNLOAD_TIMEOUT_MS = 15000
const UNLOAD_POLL_MS = 20
// Images travel through REST uploads, not Yjs, so no document message comes near this.
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024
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
 * LISTENs on `document_status`, `document_reset` and `document_flush` on its own connection,
 * reconnecting with backoff when the connection drops. After a reconnect `onResync` runs, as
 * notifications may have been missed.
 */
const createDocumentListener = ({ onStatus, onReset, onFlush, onResync }) => {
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
      if (!stopped) console.error(`Collab document listener connection failed: ${error.message}`)
      onLost()
    })
    next.on('end', onLost)
    next.on('notification', (message) => {
      if (!message.payload) return
      if (message.channel === STATUS_CHANNEL) onStatus(message.payload)
      else if (message.channel === RESET_CHANNEL) onReset(message.payload)
      else if (message.channel === FLUSH_CHANNEL) onFlush(message.payload)
    })
    try {
      await next.connect()
      await next.query(`LISTEN ${STATUS_CHANNEL}; LISTEN ${RESET_CHANNEL}; LISTEN ${FLUSH_CHANNEL}`)
    } catch (error) {
      if (!stopped) console.error(`Collab document listener could not connect: ${error.message}`)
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

/**
 * Closes every connection to the document, runs its pending store now (skipped by the store
 * hook for a discarded document), and waits until the document is out of memory.
 *
 * A load waiting in `fetch` for this reload (`gatedLoads`) is left alone: it reads the state
 * only after the reload, so it cannot hold the old content. Any other load is waited for and
 * then closed.
 *
 * Unless discarding, a document whose last store failed is never unloaded: Hocuspocus keeps
 * such a document in memory so its edits are not lost, and the reload fails instead.
 */
const unloadDocument = async (hocuspocus, name, { discard, failedStores, gatedLoads }) => {
  const deadline = Date.now() + UNLOAD_TIMEOUT_MS
  const storeId = `onStoreDocument-${name}`
  for (;;) {
    const document = hocuspocus.documents.get(name)
    const loading = hocuspocus.loadingDocuments.has(name) && !gatedLoads.has(name)
    if (!document && !loading) return
    if (Date.now() > deadline) throw new Error(`Collab document ${name} did not unload in time.`)
    if (document) {
      for (const connection of document.getConnections()) closeConnection(connection, RESET)
      if (hocuspocus.debouncer.isDebounced(storeId)) {
        await hocuspocus.debouncer.executeNow(storeId)
      } else if (!hocuspocus.debouncer.isCurrentlyExecuting(storeId)) {
        if (!discard && failedStores.has(name)) {
          throw new Error(`The last store of collab document ${name} failed; it stays in memory.`)
        }
        hocuspocus.unloadDocument(document)
      }
    }
    await sleep(UNLOAD_POLL_MS)
  }
}

// Per-server state that replaceDocumentState needs.
const serverState = new WeakMap()

/**
 * Creates the collab server (not yet listening: call `listen()`). `server.hocuspocus` is the
 * Hocuspocus instance; `server.destroy()` closes connections, stores pending edits and stops
 * the document listener.
 */
export function createCollabServer({ port, debounce = 2000, maxDebounce = 10000 } = {}) {
  // Users whose changes reached each document since its last store, for the edit log.
  const editors = new Map()
  // Documents being unloaded for a reload (name → promise): new connections to them wait.
  const reloads = new Map()
  // Documents whose in-memory state is being dropped: their stores are skipped.
  const discarding = new Set()
  // Documents whose last store failed (Hocuspocus keeps them in memory).
  const failedStores = new Set()
  // Documents whose load is waiting in fetch for a reload to finish.
  const gatedLoads = new Set()
  // Bumped on every status notification, so a connection that authenticated while one
  // arrived is checked again once it is set up.
  let statusEpoch = 0
  let hocuspocus

  /**
   * Closes every connection to the document and unloads it, storing pending edits unless
   * `discard`, then runs `work` before new connections may load it again.
   */
  const reloadDocument = async (name, { discard = false } = {}, work = async () => {}) => {
    // One reload of a document at a time.
    while (reloads.has(name)) await reloads.get(name)
    let release
    reloads.set(name, new Promise((resolve) => (release = resolve)))
    if (discard) discarding.add(name)
    try {
      await unloadDocument(hocuspocus, name, { discard, failedStores, gatedLoads })
      await work()
    } finally {
      discarding.delete(name)
      reloads.delete(name)
      release()
    }
  }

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

  /**
   * Runs the document's pending store now and waits for any store in progress. True when every
   * edit held in memory is stored (or the document is not in memory), false otherwise.
   */
  const flushDocument = async (name) => {
    const storeId = `onStoreDocument-${name}`
    const deadline = Date.now() + FLUSH_DEADLINE_MS
    while (reloads.has(name)) await reloads.get(name)
    for (;;) {
      const document = hocuspocus.documents.get(name)
      if (!document) return true
      if (hocuspocus.debouncer.isDebounced(storeId)) {
        try {
          await hocuspocus.debouncer.executeNow(storeId)
        } catch {
          return false
        }
      } else if (hocuspocus.debouncer.isCurrentlyExecuting(storeId) || document.saveMutex?.isLocked?.()) {
        await sleep(UNLOAD_POLL_MS)
      } else {
        return !failedStores.has(name)
      }
      if (Date.now() > deadline) return false
    }
  }

  const listener = createDocumentListener({
    onStatus: (payload) => {
      statusEpoch += 1
      const documentId = documentIdOf(`document:${payload}`)
      if (documentId) reevaluateDocument(documentId)
    },
    onReset: (payload) => {
      const documentId = documentIdOf(`document:${payload}`)
      if (!documentId) return
      reloadDocument(collabDocumentName(documentId), { discard: true }).catch((error) =>
        console.error(`Could not drop reset document ${documentId}:`, error))
    },
    onFlush: (payload) => {
      const [documentPart, requestId] = String(payload).split(':')
      const documentId = documentIdOf(`document:${documentPart}`)
      if (!documentId || !requestId) return
      flushDocument(collabDocumentName(documentId))
        .catch((error) => {
          console.error(`Could not store document ${documentId} on request:`, error)
          return false
        })
        .then((stored) => query('SELECT pg_notify($1, $2)', [FLUSHED_CHANNEL, `${documentId}:${requestId}:${stored ? 'ok' : 'failed'}`]))
        .catch((error) => console.error(`Could not answer a store request for document ${documentId}:`, error))
    },
    // A missed status change or reset: every open document reconnects, which re-checks access
    // and loads the stored state. Storing first is safe even after a missed reset, because
    // the reset state deletes everything that was stored before it.
    onResync: () => {
      statusEpoch += 1
      for (const name of [...hocuspocus.documents.keys()]) {
        reloadDocument(name).catch((error) => console.error(`Could not reload document ${name}:`, error))
      }
    },
  })

  const database = new Database({
    async fetch({ documentName }) {
      // A connection that authenticated before a reload began may get here while it runs:
      // read the state only once the reload (and any replacement it writes) is done.
      if (reloads.has(documentName)) {
        gatedLoads.add(documentName)
        try {
          while (reloads.has(documentName)) await reloads.get(documentName)
        } finally {
          gatedLoads.delete(documentName)
        }
      }
      const row = (await query('SELECT ydoc FROM document_state WHERE document_id=$1', [documentIdOf(documentName)])).rows[0]
      return row ? new Uint8Array(row.ydoc) : null
    },
    async store({ documentName, state }) {
      // Replaced by another process: storing the old in-memory state again is pointless.
      if (discarding.has(documentName)) return
      const userIds = [...(editors.get(documentName) ?? [])]
      editors.delete(documentName)
      try {
        await storeDocumentState(documentIdOf(documentName), state, userIds)
        failedStores.delete(documentName)
      } catch (error) {
        failedStores.add(documentName)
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
    websocketOptions: { maxPayload: MAX_MESSAGE_BYTES },
    extensions: [database],

    async onAuthenticate({ token, documentName, connectionConfig }) {
      await reloads.get(documentName)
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
      failedStores.delete(documentName)
    },

    async onListen() {
      await listener.start()
    },

    async onDestroy() {
      await listener.stop()
    },
  })
  hocuspocus = server.hocuspocus
  serverState.set(server, { reloadDocument })
  return server
}

/**
 * Replaces a document's content wholesale from inside the collab process. Stores are a CRDT
 * union, so the in-memory document would merge old text back into the replacement: this
 * closes every connection to `document:<id>`, stores and unloads the in-memory document, then
 * overwrites document_state (overwriteDocumentState: no merge). New connections wait meanwhile;
 * reconnecting providers load the replacement. Other processes use resetLiveDocument instead.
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
  await state.reloadDocument(collabDocumentName(documentId), {}, () =>
    overwriteDocumentState(documentId, ydocState, editorUserId))
}
