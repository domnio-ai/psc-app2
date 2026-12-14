import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const workspace = read('src/modules/meetings/MeetingsWorkspace.tsx');
const css = read('src/modules/meetings/minutes-workspace.css');
const route = read('backend/src/meetings/meetings-routes.js');

test('minutes open in the shared A4 editor instead of an inline canvas', () => {
  assert.doesNotMatch(workspace, /className="meeting-minutes-editor-canvas"/);
  assert.match(workspace, /className="meeting-minutes-live-card"/);
  assert.match(workspace, /\{minutesEditorOpen && selected && <LiveMeetingMinutes/);
  assert.doesNotMatch(workspace, /meeting-minutes-preview-column/);
});

test('minute canvas has a centered document surface, functional formatting controls and responsive sizing', () => {
  assert.match(css, /\.meeting-minutes-authoring-layout\{display:block/);
  assert.match(css, /max-width:850px/);
  assert.match(css, /font-size:13px;line-height:1\.66/);
  assert.match(css, /meeting-minutes-quick-tools button:hover/);
  assert.match(css, /meeting-minutes-formatting-toolbar/);
  assert.match(css, /@media\(max-width:760px\)/);
});

test('R1.6 keeps attendance synchronisation and approval-to-Repository routes present', () => {
  // The minutes are a live document: attendance changes no longer rewrite them from the browser.
  assert.match(workspace, /Attendance saved\. Update the Attendance section in the minutes if it needs to change\./);
  assert.doesNotMatch(workspace, /meetingsApi\.saveMinutes\(token, selected\.id, syncedContent\)/);
  assert.match(route, /replaceMinutesAttendanceSection\(String\(latest\.content\|\|''\),detail\.participants\)/);
  assert.match(route, /persistApprovedMeetingMinutes\(client,meeting,updated,req\.user\.id,prepared\)/);
});