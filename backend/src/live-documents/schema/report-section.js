// Report document structure shared by the browser editor and the Node server.
// Browser-safe: no Node-only imports in this folder.
import { Node, mergeAttributes } from '@tiptap/core'

/**
 * Returns a copy of document JSON in which every top-level reportSection has a unique
 * sectionId: missing ids and repeats of an earlier id get a new UUID; the first use of an
 * id is kept. Run wherever sections are created without an editor (UniqueID only runs in
 * one), so collaborating clients never race to assign different ids to the same section.
 */
export const ensureSectionIds = (json) => {
  if (!Array.isArray(json?.content)) return json
  const seen = new Set()
  return {
    ...json,
    content: json.content.map((node) => {
      if (node?.type !== 'reportSection') return node
      const current = node.attrs?.sectionId
      const sectionId = current && !seen.has(current) ? current : globalThis.crypto.randomUUID()
      seen.add(sectionId)
      return sectionId === current ? node : { ...node, attrs: { ...node.attrs, sectionId } }
    }),
  }
}

/** Top node: every block of a report lives inside a section. */
export const ReportDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'reportSection+',
})

/** Heading of a section; the outline reads its text. */
export const SectionTitle = Node.create({
  name: 'sectionTitle',
  content: 'inline*',
  defining: true,

  parseHTML() {
    // Above Heading's default priority (50), so <h2 data-section-title> never parses as an ordinary heading.
    return [{ tag: 'h2[data-section-title]', priority: 60 }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['h2', mergeAttributes({ 'data-section-title': '' }, HTMLAttributes), 0]
  },
})

/**
 * A titled section of a report. Deliberately not in the `block` group: only the
 * document holds sections, so they cannot nest inside sections, lists or quotes.
 */
export const ReportSection = Node.create({
  name: 'reportSection',
  content: 'sectionTitle block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      sectionId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-section-id') || null,
        renderHTML: (attributes) => (attributes.sectionId ? { 'data-section-id': attributes.sectionId } : {}),
      },
      templateKey: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-template-key') || null,
        renderHTML: (attributes) => (attributes.templateKey ? { 'data-template-key': attributes.templateKey } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'section[data-report-section]' }]
  },

  renderHTML({ HTMLAttributes }) {
    // UniqueID also renders its global attribute as data-sectionId; data-section-id is the one we keep.
    const { 'data-sectionId': _uniqueIdCopy, ...attributes } = HTMLAttributes
    return ['section', mergeAttributes({ 'data-report-section': '' }, attributes), 0]
  },
})
