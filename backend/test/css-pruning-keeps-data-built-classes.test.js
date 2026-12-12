import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// The CSS pruner (scripts/prune-unused-css.cjs) once dropped rules for classes the app builds from
// data, e.g. `theme-preview ${theme.toLowerCase().replaceAll(" ", "-")}`. These must stay.
const read = (path) => fs.readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
const kept = {
  'settings.css': ['.theme-preview.executive-gold', '.theme-preview.sage-ivory'],
  'modules/meetings/meetings.css': ['.meeting-response-status.tentative'],
  'assignments-phase3.css': ['.assignment-health.at-risk'],
  'modules/repository/repository-records-v2.css': ['.needs-revision', '.ready-with-minor-issues', '.significant-gaps'],
  'felix-admin.css': ['.severity.informational'],
}

for (const [file, selectors] of Object.entries(kept)) {
  test(`${file} keeps the rules for classes built from data`, () => {
    const css = read(file)
    for (const selector of selectors) assert.ok(css.includes(selector), `${selector} is missing from ${file}`)
  })
}
