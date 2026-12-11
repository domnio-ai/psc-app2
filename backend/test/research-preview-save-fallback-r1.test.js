import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const testDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(testDir, '../..');
const app = readFileSync(resolve(projectRoot, 'src', 'App.tsx'), 'utf8');
const modal = readFileSync(resolve(projectRoot, 'src', 'modules', 'research', 'components', 'ResearchReportPreviewModal.tsx'), 'utf8');
const css = readFileSync(resolve(projectRoot, 'src', 'modules', 'research', 'styles', 'research-report-preview-modal.css'), 'utf8');
test('unsaved local preview is visibly labelled and cannot be exported as a saved PDF', () => {
  assert.match(modal, /previewWarning\?: string/);
  assert.match(modal, /research-preview-unsaved-warning/);
  assert.match(modal, /Boolean\(props\.previewWarning\)/);
  assert.match(css, /\.research-preview-unsaved-warning/);
});