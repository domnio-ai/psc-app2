import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { createLiveTestDatabase, requireLiveDb, seedTask, seedUsers } from './support/live-db.js'
import { doc, section } from './support/live-doc-states.js'

const execFileAsync = promisify(execFile)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Polls `check` until it returns a truthy value or `ms` passes; returns the last value. */
const waitFor = async (check, ms, interval = 50) => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value || Date.now() >= deadline) return value
    await sleep(interval)
  }
}

/** Appends text to the first paragraph of the report, as an editor would. */
const typeText = (ydoc, value) => {
  const fragment = ydoc.getXmlFragment('default')
  const [paragraph] = fragment.createTreeWalker((node) => node.nodeName === 'paragraph')
  assert.ok(paragraph, 'the report has a paragraph')
  const textNode = paragraph.toArray().find((node) => node instanceof Y.XmlText)
  if (textNode) textNode.insert(textNode.length, value)
  else paragraph.push([new Y.XmlText(value)])
}

/** Appends a report section, as an editor would. */
const addSection = (ydoc, title, value) => {
  const sectionNode = new Y.XmlElement('reportSection')
  const titleNode = new Y.XmlElement('sectionTitle')
  const paragraph = new Y.XmlElement('paragraph')
  ydoc.transact(() => {
    const fragment = ydoc.getXmlFragment('default')
    fragment.push([sectionNode])
    sectionNode.setAttribute('sectionId', globalThis.crypto.randomUUID())
    sectionNode.push([titleNode, paragraph])
    titleNode.push([new Y.XmlText(title)])
    paragraph.push([new Y.XmlText(value)])
  })
}

const documentText = (ydoc) => ydoc.getXmlFragment('default').toString()

// One database per file: db.js creates its pool when first imported.
test('live collab service', async (t) => {
  if (requireLiveDb(t)) return
  const db = await createLiveTestDatabase()
  process.env.DATABASE_URL = db.url
  process.env.JWT_SECRET ||= 'test-jwt-secret-for-live-db-tests-0123456789'
  const servers = new Set()
  const providers = new Set()
  let appPool
  try {
    ;({ db: appPool } = await import('../src/db.js'))
    const { createToken } = await import('../src/auth.js')
    const service = await import('../src/live-documents/document-service.js')
    const { jsonToYdocState } = await import('../src/live-documents/render.js')
    const { createCollabServer, replaceDocumentState } = await import('../src/live-documents/collab.js')

    const tokenFor = async (user) => {
      const { rows } = await db.pool.query('SELECT id, email, role, token_version FROM users WHERE id=$1', [user.id])
      return createToken(rows[0])
    }
    const setup = async () => {
      const users = await seedUsers(db.pool)
      const { assignmentId, taskId } = await seedTask(db.pool, users)
      const document = await service.getOrCreateTaskReportDocument(users.owner, assignmentId, taskId)
      return { users, taskId, document }
    }
    const startServer = async (options = {}) => {
      const server = createCollabServer({ port: 0, ...options })
      servers.add(server)
      await server.listen()
      return server
    }
    const stopServer = async (server) => {
      servers.delete(server)
      await server.destroy()
    }
    /** A provider for the document; resolves once it is synced or authentication fails. */
    const connect = (server, token, documentId, events = {}) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('provider did not sync or fail in time')), 10000)
        const provider = new HocuspocusProvider({
          url: `ws://127.0.0.1:${server.address.port}`,
          name: `document:${documentId}`,
          token,
          WebSocketPolyfill: WebSocket,
          document: new Y.Doc(),
          onSynced: () => {
            clearTimeout(timer)
            resolve(provider)
          },
          onAuthenticationFailed: (data) => {
            events.onAuthenticationFailed?.(data)
            clearTimeout(timer)
            resolve(provider)
          },
        })
        providers.add(provider)
      })
    const disconnect = (provider) => {
      providers.delete(provider)
      provider.destroy()
    }
    const stored = async (documentId) =>
      (await db.pool.query('SELECT ydoc, content_text FROM document_state WHERE document_id=$1', [documentId])).rows[0]
    const storedText = async (documentId) => (await stored(documentId)).content_text
    /** Resolves once the server has acknowledged every local change. */
    const acknowledged = (provider) => waitFor(() => !provider.hasUnsyncedChanges, 5000)

    const server = await startServer()

    await t.test('the owner\'s typing is stored within 3 s of reaching the server', async () => {
      const { users, document } = await setup()
      const owner = await connect(server, await tokenFor(users.owner), document.id)
      assert.equal(owner.authorizedScope, 'read-write')
      typeText(owner.document, 'owner wrote this')
      assert.ok(await acknowledged(owner), 'the server acknowledged the update')
      const text = await waitFor(async () => (await storedText(document.id)).includes('owner wrote this'), 3000)
      assert.ok(text, 'content_text contains the typed text')
      const log = await db.pool.query('SELECT user_id FROM document_edit_log WHERE document_id=$1', [document.id])
      assert.deepEqual(log.rows.map((row) => row.user_id), [users.owner.id])
      disconnect(owner)
    })

    await t.test('a read-only provider\'s updates never reach the server document or document_state (A8)', async () => {
      const { users, document } = await setup()
      const owner = await connect(server, await tokenFor(users.owner), document.id)
      const reviewer = await connect(server, await tokenFor(users.reviewer), document.id)
      assert.equal(reviewer.authorizedScope, 'readonly')
      const before = await stored(document.id)
      typeText(reviewer.document, 'reviewer sneaked this in')
      // Past the 2 s store debounce.
      await sleep(3500)
      const after = await stored(document.id)
      assert.ok(Buffer.from(after.ydoc).equals(Buffer.from(before.ydoc)), 'document_state.ydoc is unchanged')
      assert.doesNotMatch(after.content_text, /reviewer sneaked/)
      const live = server.hocuspocus.documents.get(`document:${document.id}`)
      assert.ok(live, 'the document is loaded while the owner is connected')
      assert.doesNotMatch(documentText(live), /reviewer sneaked/)
      assert.doesNotMatch(documentText(owner.document), /reviewer sneaked/)
      disconnect(reviewer)
      disconnect(owner)
    })

    await t.test('an invalid token, an outsider and a user who must change their password are refused', async () => {
      const { users, document } = await setup()
      const failures = []
      const attempt = async (token) => {
        let failed = null
        const provider = await connect(server, token, document.id, { onAuthenticationFailed: (data) => (failed = data) })
        failures.push(failed)
        assert.equal(provider.isSynced, false)
        disconnect(provider)
      }
      await attempt('not-a-valid-token')
      await attempt(await tokenFor(users.outsider))
      await db.pool.query('UPDATE users SET must_change_password=TRUE WHERE id=$1', [users.owner.id])
      await attempt(await tokenFor(users.owner))
      assert.equal(failures.length, 3)
      assert.ok(failures.every(Boolean), 'onAuthenticationFailed fired for each')
    })

    await t.test('after the task is submitted, the owner\'s next update is refused within 2 s', async (st) => {
      const { users, taskId, document } = await setup()
      const owner = await connect(server, await tokenFor(users.owner), document.id)
      typeText(owner.document, 'before the lock')
      assert.ok(await waitFor(async () => (await storedText(document.id)).includes('before the lock'), 5000))

      // A dropped LISTEN connection is re-established.
      const listenerPids = async () =>
        (await db.pool.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND application_name='app2-collab-listen'"))
          .rows.map((row) => row.pid)
      const [first] = await listenerPids()
      assert.ok(first, 'the collab server is listening')
      const logged = st.mock.method(console, 'error', () => {})
      await db.pool.query('SELECT pg_terminate_backend($1)', [first])
      const second = await waitFor(async () => (await listenerPids()).find((pid) => pid !== first), 10000)
      assert.ok(second, 'the listener reconnected')
      assert.ok(logged.mock.calls.length >= 1, 'the dropped listener connection was logged')
      logged.mock.restore()
      // LISTEN runs right after connecting; give it a moment.
      await sleep(200)

      await db.pool.query("UPDATE assignment_tasks SET contribution_status='Ready for Integration' WHERE id=$1", [taskId])
      await sleep(2000)
      typeText(owner.document, ' after the lock')
      // Past the debounce, and long enough for the provider to reconnect as read-only.
      const readOnly = await waitFor(() => owner.isAuthenticated && owner.authorizedScope === 'readonly', 5000)
      assert.ok(readOnly, 'the owner\'s provider re-authenticated as read-only')
      await sleep(2500)
      assert.doesNotMatch(await storedText(document.id), /after the lock/)
      const live = server.hocuspocus.documents.get(`document:${document.id}`)
      if (live) assert.doesNotMatch(documentText(live), /after the lock/)
      disconnect(owner)
    })

    await t.test('replaceDocumentState replaces the content; the reconnecting owner does not bring old text back', async () => {
      const { users, document } = await setup()
      const owner = await connect(server, await tokenFor(users.owner), document.id)
      typeText(owner.document, 'old')
      assert.ok(await waitFor(async () => /old/.test(await storedText(document.id)), 5000))
      // An edit the server holds but has not stored yet (inside the 2 s debounce): a new
      // top-level section, which deleting the old sections does not delete.
      addSection(owner.document, 'Unstored', 'unstored words')
      assert.ok(await acknowledged(owner))
      assert.doesNotMatch(await storedText(document.id), /unstored/)
      let reconnected = false
      owner.on('synced', () => (reconnected = true))
      const replacement = jsonToYdocState(doc(section(globalThis.crypto.randomUUID(), 'Replaced', 'new')))
      await replaceDocumentState(server, document.id, replacement)
      assert.ok(await waitFor(() => reconnected, 10000), 'the owner reconnected')
      assert.ok(await waitFor(() => /new/.test(documentText(owner.document)), 5000), 'the owner sees the new text')
      // Past the debounce: whatever the owner synced back has been stored.
      await sleep(3000)
      const text = await storedText(document.id)
      assert.match(text, /new/)
      assert.doesNotMatch(text, /old|unstored/)
      assert.doesNotMatch(documentText(owner.document), /old|unstored/)
      disconnect(owner)
    })

    await t.test('resetLiveDocument from another process: the collab server drops the document without storing it', async () => {
      const { users, document } = await setup()
      // A long debounce, so the edit below is still waiting to be stored when the reset arrives.
      const own = await startServer({ debounce: 60000, maxDebounce: 120000 })
      const owner = await connect(own, await tokenFor(users.owner), document.id)
      typeText(owner.document, 'old')
      assert.ok(await acknowledged(owner))
      // Store "old" by itself: the owner's last connection closes, which stores at once.
      disconnect(owner)
      assert.ok(await waitFor(async () => /old/.test(await storedText(document.id)), 5000))
      const editor = await connect(own, await tokenFor(users.owner), document.id)
      // Held by the server and waiting to be stored: a store of it would record the owner.
      typeText(editor.document, ' more')
      assert.ok(await acknowledged(editor))
      let reconnected = false
      editor.on('synced', () => (reconnected = true))

      const replacement = jsonToYdocState(doc(section(globalThis.crypto.randomUUID(), 'Reset', 'new')))
      await execFileAsync(
        process.execPath,
        [fileURLToPath(new URL('./support/live-reset-child.js', import.meta.url)), document.id,
          Buffer.from(replacement).toString('base64'), users.manager.id],
        { env: process.env, timeout: 30000 },
      )
      const afterReset = await db.pool.query('SELECT updated_at, updated_by, content_text FROM document_state WHERE document_id=$1', [document.id])
      assert.equal(afterReset.rows[0].updated_by, users.manager.id)
      assert.match(afterReset.rows[0].content_text, /new/)
      assert.doesNotMatch(afterReset.rows[0].content_text, /old/)

      assert.ok(await waitFor(() => reconnected, 10000), 'the owner reconnected')
      assert.ok(await waitFor(() => /new/.test(documentText(editor.document)), 5000), 'the owner sees the new text')
      assert.doesNotMatch(documentText(editor.document), /old|more/)
      // The dropped in-memory document was never stored again (that store would record the owner).
      await sleep(1000)
      const later = await db.pool.query('SELECT updated_at, updated_by, content_text FROM document_state WHERE document_id=$1', [document.id])
      assert.equal(later.rows[0].updated_by, users.manager.id, 'no store after the reset')
      assert.equal(later.rows[0].updated_at.getTime(), afterReset.rows[0].updated_at.getTime())
      assert.match(later.rows[0].content_text, /new/)
      assert.doesNotMatch(later.rows[0].content_text, /old|more/)
      disconnect(editor)
      await stopServer(own)
      assert.doesNotMatch(await storedText(document.id), /old|more/)
    })

    await t.test('a WebSocket message over 32 MB closes the socket', async (st) => {
      // Hocuspocus logs the refused frame.
      st.mock.method(console, 'error', () => {})
      const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}`)
      await new Promise((resolve, reject) => {
        socket.once('open', resolve)
        socket.once('error', reject)
      })
      const closed = new Promise((resolve) => socket.once('close', (code) => resolve(code)))
      socket.on('error', () => {})
      socket.send(Buffer.alloc(32 * 1024 * 1024 + 1))
      assert.equal(await closed, 1009)
    })

    await t.test('a connection that authenticates while replaceDocumentState runs loads the replacement', async () => {
      const { users, document } = await setup()
      const token = await tokenFor(users.owner)
      const usersLock = await db.pool.connect()
      const rowLock = await db.pool.connect()
      let replacing = null
      try {
        // Hold the owner's token check (it reads users) until replaceDocumentState is under way.
        await usersLock.query('BEGIN')
        await usersLock.query('LOCK TABLE users IN ACCESS EXCLUSIVE MODE')
        const connecting = connect(server, token, document.id)
        const waitingOnUsers = async () =>
          (await db.pool.query("SELECT count(*)::int n FROM pg_locks WHERE NOT granted AND relation='users'::regclass")).rows[0].n > 0
        assert.ok(await waitFor(waitingOnUsers, 5000), 'the token check is waiting')

        // Hold the overwrite (it locks the document_state row) so the replacement is not yet committed.
        await rowLock.query('BEGIN')
        await rowLock.query('SELECT 1 FROM document_state WHERE document_id=$1 FOR UPDATE', [document.id])
        const replacement = jsonToYdocState(doc(section(globalThis.crypto.randomUUID(), 'Replaced', 'replacement words')))
        replacing = replaceDocumentState(server, document.id, replacement)
        await sleep(300)

        // The token check finishes while the old state is still the committed one.
        await usersLock.query('COMMIT')
        await sleep(700)
        await rowLock.query('COMMIT')
        await replacing
        const provider = await connecting
        assert.ok(await waitFor(() => /replacement words/.test(documentText(provider.document)), 5000), 'the client has the replacement')
        const live = server.hocuspocus.documents.get(`document:${document.id}`)
        assert.ok(live, 'the document is loaded')
        assert.match(documentText(live), /replacement words/)
        disconnect(provider)
      } finally {
        await usersLock.query('ROLLBACK').catch(() => {})
        await rowLock.query('ROLLBACK').catch(() => {})
        usersLock.release()
        rowLock.release()
        await replacing?.catch(() => {})
      }
    })

    await t.test('a reload never drops a document whose last store failed', async (st) => {
      const { users, document } = await setup()
      const name = `document:${document.id}`
      const own = await startServer({ debounce: 60000, maxDebounce: 120000 })
      const logged = st.mock.method(console, 'error', () => {})
      await db.pool.query(`CREATE OR REPLACE FUNCTION live_test_refuse_state() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'document_state refused for test'; END; $$ LANGUAGE plpgsql`)
      await db.pool.query(`CREATE TRIGGER live_test_refuse_state BEFORE INSERT OR UPDATE ON document_state
        FOR EACH ROW WHEN (NEW.document_id = '${document.id}') EXECUTE FUNCTION live_test_refuse_state()`)
      try {
        const owner = await connect(own, await tokenFor(users.owner), document.id)
        typeText(owner.document, 'kept in memory')
        assert.ok(await acknowledged(owner))
        // The last connection closes: the store runs and fails, so Hocuspocus keeps the document.
        disconnect(owner)
        assert.ok(await waitFor(() => logged.mock.calls.length > 0, 5000), 'the failed store was logged')
        await sleep(200)
        assert.ok(own.hocuspocus.documents.has(name), 'the document stays in memory')

        const replacement = jsonToYdocState(doc(section(globalThis.crypto.randomUUID(), 'Replaced', 'replacement words')))
        await assert.rejects(replaceDocumentState(own, document.id, replacement), /store/)
        assert.match(documentText(own.hocuspocus.documents.get(name)), /kept in memory/)
        assert.doesNotMatch(await storedText(document.id), /replacement words/)

        // A listener reconnect reloads open documents; this one must stay.
        const listenerPids = async () =>
          (await db.pool.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND application_name='app2-collab-listen'"))
            .rows.map((row) => row.pid)
        const before = await listenerPids()
        for (const pid of before) await db.pool.query('SELECT pg_terminate_backend($1)', [pid])
        assert.ok(await waitFor(async () => {
          const now = await listenerPids()
          return now.length >= before.length && now.every((pid) => !before.includes(pid))
        }, 10000), 'the listeners reconnected')
        await sleep(500)
        assert.ok(own.hocuspocus.documents.has(name), 'the document is still in memory after the resync')
        assert.match(documentText(own.hocuspocus.documents.get(name)), /kept in memory/)
      } finally {
        await db.pool.query('DROP TRIGGER IF EXISTS live_test_refuse_state ON document_state')
      }
      // Stores work again: the next store keeps the edit.
      const owner = await connect(own, await tokenFor(users.owner), document.id)
      typeText(owner.document, ' and stored')
      assert.ok(await acknowledged(owner))
      disconnect(owner)
      assert.ok(await waitFor(async () => /kept in memory and stored/.test(await storedText(document.id)), 5000))
      logged.mock.restore()
      await stopServer(own)
    })

    await t.test('flushLiveDocument stores pending edits now, with another collab server listening too', async () => {
      const { flushLiveDocument } = await import('../src/live-documents/store-flush.js')
      const { users, document } = await setup()
      // `server` (holding nothing for this document) also listens and answers first.
      const own = await startServer({ debounce: 60000, maxDebounce: 120000 })
      const owner = await connect(own, await tokenFor(users.owner), document.id)
      typeText(owner.document, 'flushed before the snapshot')
      assert.ok(await acknowledged(owner))
      assert.doesNotMatch(await storedText(document.id), /flushed before the snapshot/)
      await flushLiveDocument(document.id)
      assert.match(await storedText(document.id), /flushed before the snapshot/)
      // Not in memory anywhere: answered at once.
      const { document: other } = await setup()
      const started = Date.now()
      await flushLiveDocument(other.id)
      assert.ok(Date.now() - started < 2000, 'a document no server holds is flushed at once')
      disconnect(owner)
      await stopServer(own)
    })

    await t.test('server.destroy() stores pending edits', async () => {
      const { users, document } = await setup()
      const own = await startServer({ debounce: 60000, maxDebounce: 120000 })
      const owner = await connect(own, await tokenFor(users.owner), document.id)
      typeText(owner.document, 'pending at shutdown')
      assert.ok(await acknowledged(owner))
      assert.doesNotMatch(await storedText(document.id), /pending at shutdown/)
      await stopServer(own)
      assert.match(await storedText(document.id), /pending at shutdown/)
      disconnect(owner)
    })

    await stopServer(server)
  } finally {
    for (const provider of providers) provider.destroy()
    for (const server of servers) await server.destroy().catch(() => {})
    await appPool?.end().catch(() => {})
    await db.drop()
  }
})
