// Template documents and template changes for live report documents. Pure (no DB) and
// browser-safe: the editor applies a template change locally, the server builds new documents.
//
// The one hard rule of a template change: no text is ever dropped. Content that matches no
// target section goes to a final "Not placed" section.
import { ensureSectionIds } from './report-section.js'

export const NOT_PLACED_TITLE = 'Not placed'

const textNodes = (value) => (value ? [{ type: 'text', text: value }] : [])

const sectionTitle = (title) => {
  const content = textNodes(title)
  return content.length ? { type: 'sectionTitle', content } : { type: 'sectionTitle' }
}

const newSection = (templateKey, title, body) => ({
  type: 'reportSection',
  attrs: { sectionId: globalThis.crypto.randomUUID(), templateKey },
  content: [sectionTitle(title), ...body],
})

const emptyParagraph = () => ({ type: 'paragraph' })

/** A document with one section per template section; no sections gives one untitled section. */
export const documentFromTemplate = (templateSections) => {
  const sections = (templateSections ?? []).map(({ key, title }) => newSection(key ?? null, title ?? '', [emptyParagraph()]))
  return { type: 'doc', content: sections.length ? sections : [newSection(null, '', [emptyParagraph()])] }
}

/** Lower-case, `&` read as `and`, whitespace collapsed. */
const normaliseTitle = (title) =>
  String(title ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()

/** Template sections with each key's first occurrence only (templates are admin-edited and unvalidated). */
const firstOfEachKey = (target) => {
  const seen = new Set()
  return (target ?? []).filter((section) => !seen.has(section.key) && seen.add(section.key))
}

/**
 * Proposes where each current section goes: same template key first, then same normalised
 * title. Each target takes at most one section; the rest get targetKey null ("Not placed").
 */
export const proposeTemplateMapping = (current, templateSections) => {
  const target = firstOfEachKey(templateSections)
  const unused = new Set(target.map((section) => section.key))
  const chosen = new Map()
  current.forEach((section, index) => {
    if (section.templateKey && unused.has(section.templateKey)) {
      chosen.set(index, section.templateKey)
      unused.delete(section.templateKey)
    }
  })
  current.forEach((section, index) => {
    if (chosen.has(index)) return
    const title = normaliseTitle(section.title)
    if (!title) return
    const match = target.find((candidate) => unused.has(candidate.key) && normaliseTitle(candidate.title) === title)
    if (match) {
      chosen.set(index, match.key)
      unused.delete(match.key)
    }
  })
  return current.map((section, index) => ({
    sectionId: section.sectionId,
    title: section.title,
    targetKey: chosen.get(index) ?? null,
  }))
}

const hasBold = (marks) => marks?.some((mark) => mark.type === 'bold')

/** A section's title as a bold paragraph, or nothing when the title is empty. */
const titleParagraph = (titleNode) => {
  const content = (titleNode?.content ?? []).map((node) =>
    node.type === 'text' && !hasBold(node.marks) ? { ...node, marks: [...(node.marks ?? []), { type: 'bold' }] } : node,
  )
  return content.some((node) => node.type === 'text' && node.text.trim()) ? [{ type: 'paragraph', content }] : []
}

const titleText = (titleNode) => (titleNode?.content ?? []).map((node) => node.text ?? '').join('')

/**
 * Rebuilds `doc` for the target template: target sections in template order, each holding the
 * content of the sections mapped to it in their original order, then a "Not placed" section for
 * everything mapped to null, to an unknown key, or not in the mapping at all.
 *
 * The first section placed in a target keeps its sectionId (comments and owners follow it) and
 * takes the target title; its own title stays as a bold paragraph if it differed. Every later
 * section placed in the same target is merged in, its title kept as a bold paragraph.
 */
export const applyTemplateMapping = (doc, mapping, target) => {
  const targetKeys = new Set(target.map((section) => section.key))
  const destination = new Map()
  for (const row of mapping ?? []) {
    if (row?.sectionId && !destination.has(row.sectionId)) {
      destination.set(row.sectionId, targetKeys.has(row.targetKey) ? row.targetKey : null)
    }
  }

  const groups = new Map(target.map((section) => [section.key, []]))
  const notPlaced = []
  for (const node of doc?.content ?? []) {
    if (node?.type !== 'reportSection') continue
    const key = destination.get(node.attrs?.sectionId) ?? null
    ;(key === null ? notPlaced : groups.get(key)).push(node)
  }

  const merge = (sources, templateKey, title) => {
    if (!sources.length) return newSection(templateKey, title, [emptyParagraph()])
    const body = []
    sources.forEach((source, index) => {
      const [titleNode, ...blocks] = source.content ?? []
      const keepHeading = index > 0 || normaliseTitle(titleText(titleNode)) !== normaliseTitle(title)
      if (keepHeading) body.push(...titleParagraph(titleNode))
      body.push(...blocks)
    })
    return {
      type: 'reportSection',
      attrs: { ...sources[0].attrs, sectionId: sources[0].attrs?.sectionId ?? null, templateKey },
      content: [sectionTitle(title), ...(body.length ? body : [emptyParagraph()])],
    }
  }

  // A repeated key gets a titled empty section: its content already went to the first one.
  const placed = new Set()
  const content = target.map((section) => {
    if (placed.has(section.key)) return newSection(section.key, section.title, [emptyParagraph()])
    placed.add(section.key)
    return merge(groups.get(section.key), section.key, section.title)
  })
  if (notPlaced.length) content.push(merge(notPlaced, null, NOT_PLACED_TITLE))
  return ensureSectionIds({ ...doc, type: 'doc', content })
}
