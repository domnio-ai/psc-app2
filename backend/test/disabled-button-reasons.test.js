import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// Every button that can be disabled says why, through its title (whyDisabled) or a tooltip.
// The two report editors are covered on the live documents branch, which replaces them.
const root = new URL('../../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const exempt = new Set([
  'modules/research/components/ResearchReportWorkspace.tsx',
  'modules/assignments/components/TaskSectionWorkspace.tsx',
])
const button = /<button\b(?:[^>{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*?>/gs

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return path.endsWith('.tsx') ? [path] : []
  })
}

test('every disabled button gives a reason', () => {
  const missing = []
  for (const path of sources(root)) {
    const file = relative(root, path).replaceAll('\\', '/')
    if (exempt.has(file)) continue
    const text = readFileSync(path, 'utf8')
    for (const match of text.matchAll(button)) {
      const tag = match[0]
      if (!/\bdisabled\b(?!-)/.test(tag)) continue
      if (/\btitle=|data-tooltip=/.test(tag)) continue
      missing.push(`${file}:${text.slice(0, match.index).split('\n').length}`)
    }
  }
  assert.deepEqual(missing, [], `Disabled buttons without a reason:\n${missing.join('\n')}`)
})

test('whyDisabled says nothing while the button can be used', () => {
  const helper = readFileSync(join(root, 'components/whyDisabled.ts'), 'utf8')
  assert.match(helper, /if \(!disabled\) return undefined;/)
})

test('disabled tabs carry a reason too', () => {
  const tabs = readFileSync(join(root, 'components/App2Tabs.tsx'), 'utf8')
  assert.match(tabs, /disabledReason\?: string;/)
  assert.match(tabs, /title=\{item\.disabled \? item\.disabledReason/)
})
