import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const workspace = read('src/modules/meetings/MeetingsWorkspace.tsx');
const route = read('backend/src/meetings/meetings-routes.js');
const css = read('src/modules/meetings/minutes-workspace.css');

test('attendance updates synchronise only the Attendance section and preserve edited minutes', () => {
  // The minutes are a live document: attendance changes no longer rewrite them from the browser.
  assert.match(workspace, /Attendance saved\. Update the Attendance section in the minutes if it needs to change\./);
  assert.doesNotMatch(workspace, /meetingsApi\.saveMinutes\(token, selected\.id, syncedContent\)/);
  assert.match(route, /replaceMinutesAttendanceSection\(String\(latest\.content\|\|''\),detail\.participants\)/);
  assert.match(route, /MEETING_MINUTES_GENERATED/);
});

test('Minutes open in the shared live editor, with the Repository record shown in the workspace', () => {
  const live = read('src/modules/meetings/LiveMeetingMinutes.tsx');
  assert.match(workspace, /import LiveMeetingMinutes from "\.\/LiveMeetingMinutes"/);
  assert.match(workspace, /onClick=\{\(\) => setMinutesEditorOpen\(true\)\}>Open minutes<\/button>/);
  assert.match(workspace, /\{minutesEditorOpen && selected && <LiveMeetingMinutes/);
  assert.doesNotMatch(workspace, /<App2LexicalReportEditor\s/);
  assert.match(live, /<TaskSectionWorkspace\s+liveDocument=\{liveDocument\}/);
  assert.match(live, /const editable = view\.access === "edit" && !view\.locked;/);
  assert.match(workspace, /repository_record_number/);
  assert.match(workspace, /Official records and publication/);
  assert.match(css, /meeting-minutes-authoring-layout/);
  assert.match(css, /#ad8727|#ad8727/i);
  assert.match(css, /@media\(max-width:1150px\)/);
});

test('minutes approval creates a versioned Published Repository document transactionally', () => {
  assert.match(route, /prepareApprovedMeetingMinutesFile\(meeting,latest,req\.user\)/);
  assert.match(route, /persistApprovedMeetingMinutes\(client,meeting,updated,req\.user\.id,prepared\)/);
  assert.match(route, /INSERT INTO knowledge_items/);
  assert.match(route, /INSERT INTO knowledge_versions/);
  assert.match(route, /status='Published'/);
  assert.match(route, /MEETING_MINUTES_PUBLISHED_TO_REPOSITORY/);
  assert.match(route, /repository_document_id:outcome\.publication\.id/);
  assert.match(route, /ensureMeetingRepositoryRecordNumber\(client, item\)/);
  assert.match(route, /records_lifecycle_state='Active Record'/);
  assert.match(route, /repository_minutes_version/);
});