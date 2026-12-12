// Live document fixtures shared by the service and performance tests.
import * as Y from 'yjs'
import { YDOC_FIELD, jsonToYdocState } from '../../src/live-documents/render.js'

export const text = (value) => ({ type: 'text', text: value })

export const section = (sectionId, title, ...paragraphs) => ({
  type: 'reportSection',
  attrs: { sectionId, templateKey: null },
  content: [
    { type: 'sectionTitle', content: [text(title)] },
    ...paragraphs.map((value) => ({ type: 'paragraph', content: [text(value)] })),
  ],
})

export const doc = (...content) => ({ type: 'doc', content })

/**
 * A collaborator's next state: `previous` with its content replaced by `json`, sharing its
 * history as an editor connected to the collab server would (states are merged on store).
 */
export const editedState = (previous, json) => {
  const ydoc = new Y.Doc()
  const source = new Y.Doc()
  try {
    Y.applyUpdate(ydoc, previous)
    Y.applyUpdate(source, jsonToYdocState(json))
    const fragment = ydoc.getXmlFragment(YDOC_FIELD)
    ydoc.transact(() => {
      fragment.delete(0, fragment.length)
      fragment.insert(0, source.getXmlFragment(YDOC_FIELD).toArray().map((node) => node.clone()))
    })
    return Y.encodeStateAsUpdate(ydoc)
  } finally {
    ydoc.destroy()
    source.destroy()
  }
}

/** The stored Yjs state of a document. */
export const storedState = async (pool, documentId) =>
  new Uint8Array((await pool.query('SELECT ydoc FROM document_state WHERE document_id=$1', [documentId])).rows[0].ydoc)
