// Server-side conversions of live report documents (Node only: uses happy-dom through @tiptap/html).
import { getSchema, getText, getTextSerializersFromSchema } from '@tiptap/core'
import { Node } from '@tiptap/pm/model'
import { generateHTML, generateJSON } from '@tiptap/html'
import { TiptapTransformer } from '@hocuspocus/transformer'
import { Window } from 'happy-dom'
import * as Y from 'yjs'
import { reportExtensions } from './schema/extensions.js'
import { ensureSectionIds } from './schema/report-section.js'
import { NOT_PLACED_TITLE } from './schema/template-mapping.js'
import { sanitizeLiveDocumentHtml } from '../task-report-formatting.js'

export const YDOC_FIELD = 'default'
export { NOT_PLACED_TITLE }

const extensions = reportExtensions()
const schema = getSchema(extensions)
const textSerializers = getTextSerializersFromSchema(schema)

/**
 * Builds and validates a document. Invalid content must never reach Yjs: y-prosemirror deletes
 * elements the schema cannot build, so an invalid saved state becomes lost content in the editor.
 */
const toNode = (json) => {
  try {
    const node = Node.fromJSON(schema, json)
    node.check()
    return node
  } catch (error) {
    throw new Error(`Invalid report document: ${error.message}`, { cause: error })
  }
}

/** The blank document: one section with an empty title and one empty paragraph. */
const blankDocument = () => ensureSectionIds(schema.topNodeType.createAndFill().toJSON())

const HAPPY_DOM_SETTINGS = {
  disableJavaScriptEvaluation: true,
  disableJavaScriptFileLoading: true,
  disableCSSFileLoading: true,
  disableIframePageLoading: true,
  disableComputedStyleRendering: true,
}

const isReportSection = (node) => node.nodeType === 1 && node.matches('section[data-report-section]')
const isBlankText = (node) => node.nodeType === 3 && !node.textContent.trim()

/** Puts every run of top-level content outside a section into a section titled "Not placed". */
const wrapLooseContent = (html) => {
  const window = new Window({ settings: HAPPY_DOM_SETTINGS })
  try {
    const { document } = window
    document.body.innerHTML = String(html ?? '')
    let pending = null
    for (const child of Array.from(document.body.childNodes)) {
      if (isReportSection(child)) {
        pending = null
        continue
      }
      if (!pending) {
        if (isBlankText(child)) continue
        pending = document.createElement('section')
        pending.setAttribute('data-report-section', '')
        const title = document.createElement('h2')
        title.setAttribute('data-section-title', '')
        title.textContent = NOT_PLACED_TITLE
        pending.appendChild(title)
        document.body.insertBefore(pending, child)
      }
      pending.appendChild(child)
    }
    return document.body.innerHTML
  } finally {
    window.happyDOM.abort()
    window.happyDOM.close()
  }
}

/** Sanitised HTML of a document. */
export const jsonToHtml = (json) => sanitizeLiveDocumentHtml(generateHTML(toNode(json).toJSON(), extensions))

/** Plain text of a document: one line per block, sections separated by blank lines. */
export const jsonToText = (json) => {
  const sections = []
  toNode(json).forEach((section) => {
    // Nested blocks (lists, tables) each add a separator; collapse them so blank lines only split sections.
    sections.push(getText(section, { blockSeparator: '\n', textSerializers }).replace(/\n{2,}/g, '\n').trim())
  })
  return sections.join('\n\n')
}

/** Document JSON from HTML. Content outside sections goes into a section titled "Not placed". */
export const htmlToJson = (html) => ensureSectionIds(generateJSON(wrapLooseContent(html), extensions))

/** Yjs update holding the validated document, every section identified, in the `default` fragment. */
export const jsonToYdocState = (json) => {
  const valid = toNode(ensureSectionIds(json)).toJSON()
  const ydoc = TiptapTransformer.toYdoc(valid, YDOC_FIELD, extensions)
  try {
    return Y.encodeStateAsUpdate(ydoc)
  } finally {
    ydoc.destroy()
  }
}

/** Validated document JSON from a Y.Doc; an empty or missing fragment reads as the blank document. */
export const ydocToJson = (ydoc) => {
  const json = TiptapTransformer.fromYdoc(ydoc, YDOC_FIELD)
  if (!json?.content?.length) return blankDocument()
  return toNode(json).toJSON()
}

/**
 * Validated document JSON from a Yjs update, with every schema attribute present.
 * An empty or missing fragment reads as the blank document.
 */
export const ydocStateToJson = (state) => {
  const ydoc = new Y.Doc()
  try {
    Y.applyUpdate(ydoc, state)
    return ydocToJson(ydoc)
  } finally {
    ydoc.destroy()
  }
}

/** Outline of a document, in order. */
export const listSections = (json) => {
  const sections = []
  toNode(json).forEach((section, _offset, position) => {
    // Words in the section's body (its title excluded).
    const body = section.textContent.slice((section.firstChild?.textContent ?? '').length)
    sections.push({
      sectionId: section.attrs.sectionId ?? null,
      title: section.firstChild?.textContent ?? '',
      templateKey: section.attrs.templateKey ?? null,
      position,
      words: (body.match(/\S+/g) || []).length,
      // The body as plain text, one line per block (the title excluded).
      text: section.childCount > 1
        ? getText(section.cut(section.firstChild.nodeSize), { blockSeparator: '\n', textSerializers }).replace(/\n{2,}/g, '\n').trim()
        : '',
    })
  })
  return sections
}
