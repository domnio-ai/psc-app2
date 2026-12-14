import test from 'node:test'
import assert from 'node:assert/strict'
import { jsonToText, listSections } from '../src/live-documents/render.js'
import {
  NOT_PLACED_TITLE,
  applyTemplateMapping,
  documentFromTemplate,
  proposeTemplateMapping,
} from '../src/live-documents/schema/template-mapping.js'

const ids = {
  a: '11111111-1111-4111-8111-111111111111',
  b: '22222222-2222-4222-8222-222222222222',
  c: '33333333-3333-4333-8333-333333333333',
}

const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value })
const paragraph = (...content) => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' })
const section = (sectionId, templateKey, title, ...body) => ({
  type: 'reportSection',
  attrs: { sectionId, templateKey },
  content: [title ? { type: 'sectionTitle', content: [text(title)] } : { type: 'sectionTitle' }, ...body],
})
const doc = (...content) => ({ type: 'doc', content })
const words = (value) => value.split(/\s+/).filter(Boolean)

test('documentFromTemplate builds one section per template section, in order', () => {
  const json = documentFromTemplate([
    { key: 'summary', title: 'Summary' },
    { key: 'findings', title: 'Key Findings' },
  ])
  const sections = listSections(json)
  assert.deepEqual(
    sections.map(({ title, templateKey }) => ({ title, templateKey })),
    [
      { title: 'Summary', templateKey: 'summary' },
      { title: 'Key Findings', templateKey: 'findings' },
    ],
  )
  for (const { sectionId } of sections) assert.match(sectionId, /^[0-9a-f-]{36}$/)
  assert.notEqual(sections[0].sectionId, sections[1].sectionId)
  assert.deepEqual(json.content[0].content[1], { type: 'paragraph' })
})

test('documentFromTemplate with no template sections gives one untitled section', () => {
  const json = documentFromTemplate([])
  const sections = listSections(json)
  assert.equal(sections.length, 1)
  assert.equal(sections[0].title, '')
  assert.equal(sections[0].templateKey, null)
  assert.ok(sections[0].sectionId)
})

test('proposeTemplateMapping matches on template key first', () => {
  const mapping = proposeTemplateMapping(
    [{ sectionId: ids.a, title: 'Something else', templateKey: 'findings' }],
    [
      { key: 'summary', title: 'Something else' },
      { key: 'findings', title: 'Findings' },
    ],
  )
  assert.deepEqual(mapping, [{ sectionId: ids.a, title: 'Something else', targetKey: 'findings' }])
})

test('proposeTemplateMapping matches on normalised title', () => {
  const mapping = proposeTemplateMapping(
    [
      { sectionId: ids.a, title: 'key  findings', templateKey: null },
      { sectionId: ids.b, title: ' Risks & Issues ', templateKey: 'old_key' },
    ],
    [
      { key: 'findings', title: 'Key Findings' },
      { key: 'risks', title: 'Risks and issues' },
    ],
  )
  assert.deepEqual(
    mapping.map((row) => row.targetKey),
    ['findings', 'risks'],
  )
})

test('proposeTemplateMapping uses each target at most once; the rest are not placed', () => {
  const mapping = proposeTemplateMapping(
    [
      { sectionId: ids.a, title: 'Findings', templateKey: 'findings' },
      { sectionId: ids.b, title: 'Findings', templateKey: 'findings' },
      { sectionId: ids.c, title: 'Annex', templateKey: null },
    ],
    [{ key: 'findings', title: 'Findings' }],
  )
  assert.deepEqual(
    mapping.map((row) => row.targetKey),
    ['findings', null, null],
  )
})

test('an unmatched section goes under Not placed with all its text', () => {
  const original = doc(
    section(ids.a, 'summary', 'Summary', paragraph(text('summary words'))),
    section(ids.b, null, 'Annex notes', paragraph(text('orphan text here'))),
  )
  const target = [
    { key: 'summary', title: 'Summary' },
    { key: 'findings', title: 'Findings' },
  ]
  const mapping = proposeTemplateMapping(listSections(original), target)
  assert.equal(mapping.find((row) => row.sectionId === ids.b).targetKey, null)

  const applied = applyTemplateMapping(original, mapping, target)
  const sections = listSections(applied)
  assert.deepEqual(
    sections.map((s) => s.title),
    ['Summary', 'Findings', NOT_PLACED_TITLE],
  )
  // The first section keeps its id so comments and owners follow; the new target gets a fresh one.
  assert.equal(sections[0].sectionId, ids.a)
  assert.notEqual(sections[1].sectionId, ids.a)
  assert.notEqual(sections[1].sectionId, ids.b)
  assert.deepEqual(applied.content[1].content.slice(1), [{ type: 'paragraph' }])
  const notPlaced = applied.content[2]
  assert.equal(notPlaced.attrs.templateKey, null)
  assert.deepEqual(notPlaced.content.slice(1), [
    paragraph(text('Annex notes', [{ type: 'bold' }])),
    paragraph(text('orphan text here')),
  ])
})

test('no Not placed section when every section is placed', () => {
  const original = doc(section(ids.a, 'summary', 'Summary', paragraph(text('words'))))
  const target = [{ key: 'summary', title: 'Summary' }]
  const applied = applyTemplateMapping(original, proposeTemplateMapping(listSections(original), target), target)
  assert.deepEqual(
    listSections(applied).map((s) => s.title),
    ['Summary'],
  )
})

test('two sections mapped to one target keep their order; the second title becomes a bold paragraph', () => {
  const original = doc(
    section(ids.a, null, 'Findings', paragraph(text('first body'))),
    section(ids.b, null, 'More findings', paragraph(text('second body'))),
    section(ids.c, null, 'Other', paragraph(text('third body'))),
  )
  const target = [{ key: 'findings', title: 'Findings' }]
  const mapping = [
    { sectionId: ids.b, title: 'More findings', targetKey: 'findings' },
    { sectionId: ids.a, title: 'Findings', targetKey: 'findings' },
    { sectionId: ids.c, title: 'Other', targetKey: null },
  ]
  const applied = applyTemplateMapping(original, mapping, target)
  const findings = applied.content[0]
  assert.equal(findings.attrs.sectionId, ids.a)
  assert.equal(findings.attrs.templateKey, 'findings')
  assert.deepEqual(findings.content, [
    { type: 'sectionTitle', content: [text('Findings')] },
    paragraph(text('first body')),
    paragraph(text('More findings', [{ type: 'bold' }])),
    paragraph(text('second body')),
  ])
  assert.equal(applied.content[1].attrs.sectionId, ids.c)
})

test('a renamed first section keeps its old title as a bold paragraph', () => {
  const original = doc(section(ids.a, 'findings', 'Our own heading', paragraph(text('body'))))
  const target = [{ key: 'findings', title: 'Findings' }]
  const applied = applyTemplateMapping(original, proposeTemplateMapping(listSections(original), target), target)
  assert.deepEqual(applied.content[0].content, [
    { type: 'sectionTitle', content: [text('Findings')] },
    paragraph(text('Our own heading', [{ type: 'bold' }])),
    paragraph(text('body')),
  ])
})

test('sections missing from the mapping are not placed rather than dropped', () => {
  const original = doc(
    section(ids.a, 'summary', 'Summary', paragraph(text('kept'))),
    section(ids.b, null, 'Forgotten', paragraph(text('still here'))),
  )
  const target = [{ key: 'summary', title: 'Summary' }]
  const applied = applyTemplateMapping(original, [{ sectionId: ids.a, title: 'Summary', targetKey: 'summary' }], target)
  assert.match(jsonToText(applied), /still here/)
  assert.equal(listSections(applied).at(-1).title, NOT_PLACED_TITLE)
})

// Seeded generator (mulberry32) so failures reproduce.
const generator = (seed) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296
}

const VOCABULARY = ['alpha', 'budget', 'cedar', 'delta', 'evidence', 'finding', 'gamma', 'harbour', 'issue', 'joint']
const KEYS = ['summary', 'findings', 'risks', 'actions', 'annex', null]
const TITLES = ['Summary', 'Key Findings', 'Risks & Issues', 'Next actions', 'Annex', 'Notes']

const randomDocument = (random) => {
  const pick = (list) => list[Math.floor(random() * list.length)]
  const count = 1 + Math.floor(random() * 6)
  let serial = 0
  const word = () => `${pick(VOCABULARY)}${serial++}`
  const phrase = () =>
    Array.from({ length: 1 + Math.floor(random() * 5) }, word).join(' ')
  const block = () => {
    const kind = random()
    if (kind < 0.6) return paragraph(text(phrase(), random() < 0.3 ? [{ type: 'italic' }] : undefined))
    if (kind < 0.8) return { type: 'heading', attrs: { level: 3 }, content: [text(phrase())] }
    return {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [paragraph(text(phrase()))] }],
    }
  }
  return doc(
    ...Array.from({ length: count }, () => {
      const title = random() < 0.15 ? '' : `${pick(TITLES)} ${word()}`
      const blocks = Array.from({ length: 1 + Math.floor(random() * 3) }, block)
      return section(globalThis.crypto.randomUUID(), pick(KEYS), title, ...blocks)
    }),
  )
}

const countWords = (value) => {
  const counts = new Map()
  for (const word of words(value)) counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

test('a repeated template key does not duplicate content', () => {
  const original = doc(
    section(ids.a, 'findings', 'Findings', paragraph(text('only once'))),
    section(ids.b, null, 'Other', paragraph(text('elsewhere'))),
  )
  const target = [
    { key: 'findings', title: 'Findings' },
    { key: 'findings', title: 'Findings again' },
  ]
  const mapping = proposeTemplateMapping(listSections(original), target)
  assert.deepEqual(
    mapping.map((row) => row.targetKey),
    ['findings', null],
  )
  const applied = applyTemplateMapping(original, mapping, target)
  const sections = listSections(applied)
  assert.deepEqual(
    sections.map((s) => s.title),
    ['Findings', 'Findings again', NOT_PLACED_TITLE],
  )
  assert.equal(sections[0].sectionId, ids.a)
  assert.equal(new Set(sections.map((s) => s.sectionId)).size, 3)
  assert.deepEqual(applied.content[1].content.slice(1), [{ type: 'paragraph' }])
  // No content word appears more often (or less often) after mapping; only the added title "Findings again" is new.
  const after = countWords(jsonToText(applied))
  for (const word of ['only', 'once', 'Other', 'elsewhere']) assert.equal(after.get(word), 1, word)
})

test('applyTemplateMapping never drops or repeats a word (50 seeded random documents)', () => {
  const random = generator(20261207)
  for (let index = 0; index < 50; index += 1) {
    const original = randomDocument(random)
    const target = KEYS.filter((key) => key && random() < 0.6).map((key, i) => ({ key, title: TITLES[i] }))
    // Templates are admin-edited and unvalidated: sometimes repeat a key.
    if (target.length && random() < 0.4) target.push({ ...target[0], title: 'Repeated' })
    const mapping = proposeTemplateMapping(listSections(original), target)
    const applied = applyTemplateMapping(original, mapping, target)
    // Every generated word carries a unique serial number, so each must appear exactly once.
    const appliedWords = countWords(jsonToText(applied))
    for (const word of words(jsonToText(original)).filter((value) => /\d/.test(value))) {
      assert.equal(appliedWords.get(word), 1, `document ${index}: "${word}" was dropped or repeated`)
    }
    const titles = listSections(applied).map((s) => s.title)
    assert.deepEqual(titles.slice(0, target.length), target.map((t) => t.title), `document ${index}: template order`)
  }
})
