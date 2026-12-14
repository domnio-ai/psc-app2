import test from 'node:test'
import assert from 'node:assert/strict'
import { getSchema } from '@tiptap/core'
import { Node } from '@tiptap/pm/model'
import * as Y from 'yjs'
import { reportExtensions } from '../src/live-documents/schema/extensions.js'
import { ensureSectionIds } from '../src/live-documents/schema/report-section.js'
import {
  htmlToJson,
  jsonToHtml,
  jsonToText,
  jsonToYdocState,
  listSections,
  ydocStateToJson,
} from '../src/live-documents/render.js'

const SECTION_IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
]
const ASSET_SRC = '/api/documents/44444444-4444-4444-8444-444444444444/assets/55555555-5555-4555-8555-555555555555'

const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content })
const title = (value) => ({ type: 'sectionTitle', content: [text(value)] })
// Prosemirror builds attrs with a null prototype; compare plain JSON with literals.
const plain = (value) => JSON.parse(JSON.stringify(value))
const cell = (type, value, attrs = {}) => ({ type, attrs, content: [paragraph(text(value))] })

// Minimal fixture; normalised through the schema so every default attribute is present,
// which is the shape htmlToJson and ydocStateToJson return.
const rawFixture = {
  type: 'doc',
  content: [
    {
      type: 'reportSection',
      attrs: { sectionId: SECTION_IDS[0], templateKey: 'summary' },
      content: [
        title('Summary'),
        paragraph(
          text('See '),
          text('the guidance', [{ type: 'link', attrs: { href: 'https://example.org/guide' } }]),
          text(' and '),
          text('this note', [{ type: 'commentAnchor', attrs: { commentId: 'c-1' } }, { type: 'bold' }]),
          text('. Escaped markup stays text: <p> and <div>.'),
        ),
        { type: 'paragraph', attrs: { textAlign: 'center' }, content: [text('Centred', [{ type: 'underline' }])] },
      ],
    },
    {
      type: 'reportSection',
      attrs: { sectionId: SECTION_IDS[1], templateKey: 'findings' },
      content: [
        title('Findings'),
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [paragraph(text('First'))] },
            { type: 'listItem', content: [paragraph(text('Second'))] },
          ],
        },
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'Merged header', { colspan: 2 }), cell('tableHeader', 'C')] },
            { type: 'tableRow', content: [cell('tableCell', 'Tall', { rowspan: 2 }), cell('tableCell', 'B2'), cell('tableCell', 'C2')] },
            { type: 'tableRow', content: [cell('tableCell', 'B3'), cell('tableCell', 'C3')] },
          ],
        },
      ],
    },
    {
      type: 'reportSection',
      attrs: { sectionId: SECTION_IDS[2], templateKey: null },
      content: [
        title('Annex'),
        { type: 'image', attrs: { src: ASSET_SRC, alt: 'Chart' } },
        paragraph(text('After the image')),
      ],
    },
  ],
}

const schema = getSchema(reportExtensions())
const fixture = Node.fromJSON(schema, rawFixture).toJSON()

test('the fixture is valid against the report schema', () => {
  assert.doesNotThrow(() => Node.fromJSON(schema, fixture).check())
})

test('htmlToJson(jsonToHtml(doc)) round-trips sections, merged table cells, list, link and asset image', () => {
  const html = jsonToHtml(fixture)
  assert.match(html, /<section data-report-section data-section-id="11111111-1111-4111-8111-111111111111" data-template-key="summary">/)
  assert.match(html, /<h2 data-section-title>Summary<\/h2>/)
  assert.match(html, /<span data-comment-id="c-1">/)
  assert.match(html, /colspan="2"/)
  assert.match(html, /rowspan="2"/)
  assert.ok(!/data-sectionid=/i.test(html.replace(/data-section-id/g, '')), 'no duplicate UniqueID attribute')
  assert.deepEqual(htmlToJson(html), fixture)
})

test('jsonToYdocState -> ydocStateToJson round-trips the fixture', () => {
  const state = jsonToYdocState(fixture)
  assert.ok(state instanceof Uint8Array)
  assert.ok(state.byteLength > 0)
  assert.deepEqual(ydocStateToJson(state), fixture)
})

test('listSections returns ids, titles, template keys, positions and body word counts', () => {
  const sections = listSections(fixture)
  for (const section of sections) assert.ok(Number.isInteger(section.words) && section.words >= 0)
  assert.ok(sections[0].words > 0, 'the Summary body has words')
  for (const section of sections) assert.equal(typeof section.text, 'string')
  assert.deepEqual(sections.map(({ words: _words, text: _text, ...rest }) => rest), [
    { sectionId: SECTION_IDS[0], title: 'Summary', templateKey: 'summary', position: 0 },
    { sectionId: SECTION_IDS[1], title: 'Findings', templateKey: 'findings', position: 1 },
    { sectionId: SECTION_IDS[2], title: 'Annex', templateKey: null, position: 2 },
  ])
})

test('jsonToText separates sections with blank lines', () => {
  const output = jsonToText(fixture)
  const sections = output.split('\n\n')
  assert.equal(sections.length, 3)
  assert.match(sections[0], /^Summary\nSee the guidance and this note\. Escaped markup stays text: <p> and <div>\.\nCentred$/)
  assert.match(sections[1], /^Findings\n/)
  assert.match(sections[1], /Merged header/)
  assert.match(sections[2], /^Annex\n/)
  assert.match(sections[2], /After the image$/)
})

test('htmlToJson wraps HTML without sections into one section titled Not placed', () => {
  const json = plain(htmlToJson('<h1>Old report</h1><p>Body text</p>'))
  assert.equal(json.content.length, 1)
  const [section] = json.content
  assert.equal(section.type, 'reportSection')
  assert.deepEqual(section.content[0], { type: 'sectionTitle', content: [text('Not placed')] })
  assert.equal(section.content[1].type, 'heading')
  assert.deepEqual(section.content[2], { type: 'paragraph', attrs: { textAlign: null }, content: [text('Body text')] })
})

test('htmlToJson of empty input is one blank section', () => {
  const json = htmlToJson('')
  assert.equal(json.content.length, 1)
  assert.equal(json.content[0].type, 'reportSection')
  assert.deepEqual(json.content[0].content.map((node) => node.type), ['sectionTitle', 'paragraph'])
})

test('Review Focus 5: event handlers and javascript: URLs never survive htmlToJson + jsonToHtml', () => {
  const json = htmlToJson('<p><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a></p>')
  const html = jsonToHtml(json)
  assert.ok(!/onerror/i.test(html), html)
  assert.ok(!/javascript:/i.test(html), html)
  assert.ok(!/onerror|javascript:/i.test(JSON.stringify(json)))
})

test('jsonToHtml drops javascript: links and handler attributes even when they are in the JSON', () => {
  const hostile = structuredClone(fixture)
  hostile.content[0].content[1].content[1].marks[0].attrs.href = 'javascript:alert(1)'
  hostile.content[2].content[1].attrs.src = 'javascript:alert(1)'
  const html = jsonToHtml(hostile)
  assert.ok(!/javascript:/i.test(html), html)
})

test('links keep only http, https, mailto, relative and anchor targets', () => {
  const hrefs = ['https://a.example/x', 'http://b.example/', 'mailto:c@example.org', '/tasks/1', '#part', 'ftp://d.example/', 'tel:123', 'data:text/html,x', '//evil.example/', ' java\tscript:alert(1)']
  const json = htmlToJson(`<p>${hrefs.map((href, i) => `<a href="${href}">l${i}</a> `).join('')}</p>`)
  const kept = (JSON.stringify(json).match(/"href":"[^"]*"/g) ?? []).map((match) => JSON.parse(`{${match}}`).href)
  assert.deepEqual(kept, ['https://a.example/x', 'http://b.example/', 'mailto:c@example.org', '/tasks/1', '#part'])
  const hostile = structuredClone(fixture)
  hostile.content[0].content[1].content[1].marks[0].attrs.href = 'ftp://d.example/'
  assert.ok(!jsonToHtml(hostile).includes('ftp:'))
})

test('UniqueID assigns ids for local changes only, never for remote Yjs updates', () => {
  const uniqueId = reportExtensions({ collaboration: true }).find((extension) => extension.name === 'uniqueID')
  const filter = uniqueId.options.filterTransaction
  assert.equal(typeof filter, 'function')
  const transaction = (meta) => ({ getMeta: (key) => meta[typeof key === 'string' ? key : key.key] })
  assert.equal(filter(transaction({})), true)
  assert.equal(filter(transaction({ 'y-sync$': { isChangeOrigin: true } })), false)
})

test('a base64 data: image is dropped by htmlToJson', () => {
  const json = htmlToJson('<p>Before</p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="><p>After</p>')
  const serialised = JSON.stringify(json)
  assert.ok(!serialised.includes('data:'), serialised)
  assert.ok(!serialised.includes('"image"'), serialised)
  assert.match(serialised, /Before/)
  assert.match(serialised, /After/)
})

test('images keep only asset URLs and https sources', () => {
  const json = htmlToJson(`<img src="${ASSET_SRC}"><img src="https://cdn.example.org/a.png"><img src="http://example.org/b.png"><img src="/api/other/x.png">`)
  const sources = JSON.stringify(json).match(/"src":"[^"]*"/g)
  assert.deepEqual(sources, [`"src":"${ASSET_SRC}"`, '"src":"https://cdn.example.org/a.png"'])
})

test('a data: image already in the JSON is not rendered', () => {
  const hostile = structuredClone(fixture)
  hostile.content[2].content[1].attrs.src = 'data:image/png;base64,AAAA'
  assert.ok(!jsonToHtml(hostile).includes('data:'))
})

test('reportExtensions has no duplicate extensions and disables undoRedo for collaboration', () => {
  const flatten = (extensions) => extensions.flatMap((extension) => {
    const children = extension.config.addExtensions?.call({ name: extension.name, options: extension.options, storage: {}, parent: null }) ?? []
    return [extension.name, ...flatten(children)]
  })
  const names = flatten(reportExtensions())
  assert.equal(new Set(names).size, names.length, `duplicates in ${names.join(', ')}`)
  for (const name of ['doc', 'reportSection', 'sectionTitle', 'commentAnchor', 'link', 'underline', 'image', 'textAlign', 'uniqueID', 'table', 'tableCell', 'undoRedo']) {
    assert.ok(names.includes(name), `missing ${name}`)
  }
  assert.ok(!names.includes('trailingNode'), 'trailingNode would insert a paragraph outside a section')
  assert.ok(!flatten(reportExtensions({ collaboration: true })).includes('undoRedo'))
})

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

test('schema-invalid documents are rejected with a clear error', () => {
  const loose = { type: 'doc', content: [paragraph(text('loose'))] }
  for (const convert of [jsonToHtml, jsonToText, jsonToYdocState, listSections]) {
    assert.throws(() => convert(loose), /Invalid report document/, convert.name)
  }
  assert.throws(() => jsonToYdocState({ type: 'doc', content: [{ type: 'notANode' }] }), /Invalid report document/)
  assert.throws(() => jsonToYdocState(null), /Invalid report document/)
})

test('ydocStateToJson rejects a schema-invalid Y.Doc state', () => {
  const ydoc = new Y.Doc()
  const element = new Y.XmlElement('paragraph')
  element.insert(0, [new Y.XmlText('loose')])
  ydoc.getXmlFragment('default').insert(0, [element])
  assert.throws(() => ydocStateToJson(Y.encodeStateAsUpdate(ydoc)), /Invalid report document/)
})

test('an empty Y.Doc reads as the blank document with one identified section', () => {
  const json = plain(ydocStateToJson(Y.encodeStateAsUpdate(new Y.Doc())))
  assert.equal(json.content.length, 1)
  const [section] = json.content
  assert.equal(section.type, 'reportSection')
  assert.match(section.attrs.sectionId, UUID_PATTERN)
  assert.deepEqual(section.content.map((node) => node.type), ['sectionTitle', 'paragraph'])
})

test('every section from htmlToJson has a UUID; existing ids are kept', () => {
  const blank = htmlToJson('')
  const notPlaced = htmlToJson('<p>Body</p>')
  const imported = htmlToJson(`<section data-report-section><h2 data-section-title>A</h2><p>a</p></section><section data-report-section data-section-id="${SECTION_IDS[0]}"><h2 data-section-title>B</h2><p>b</p></section>`)
  for (const json of [blank, notPlaced, imported]) {
    for (const { sectionId } of listSections(json)) assert.match(sectionId, UUID_PATTERN)
  }
  assert.equal(listSections(imported)[1].sectionId, SECTION_IDS[0])
  assert.notEqual(listSections(imported)[0].sectionId, SECTION_IDS[0])
})

test('ensureSectionIds fills missing and duplicate ids without mutating its input', () => {
  const input = {
    type: 'doc',
    content: [
      { type: 'reportSection', attrs: { sectionId: SECTION_IDS[0], templateKey: null }, content: [title('A'), paragraph(text('a'))] },
      { type: 'reportSection', attrs: { sectionId: SECTION_IDS[0], templateKey: null }, content: [title('B'), paragraph(text('b'))] },
      { type: 'reportSection', content: [title('C'), paragraph(text('c'))] },
    ],
  }
  const before = structuredClone(input)
  const output = ensureSectionIds(input)
  assert.deepEqual(input, before)
  const ids = output.content.map((section) => section.attrs.sectionId)
  assert.equal(ids[0], SECTION_IDS[0])
  for (const id of ids) assert.match(id, UUID_PATTERN)
  assert.equal(new Set(ids).size, 3)
})

test('jsonToYdocState stores ids for sections that had none', () => {
  const withoutIds = structuredClone(plain(fixture))
  withoutIds.content[0].attrs.sectionId = null
  const [first] = listSections(ydocStateToJson(jsonToYdocState(withoutIds)))
  assert.match(first.sectionId, UUID_PATTERN)
})
