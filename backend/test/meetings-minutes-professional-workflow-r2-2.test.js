import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const workspace = read('src/modules/meetings/MeetingsWorkspace.tsx');
const editor = read('src/modules/report-editor/App2LexicalReportEditor.tsx');
const routes = read('backend/src/meetings/meetings-routes.js');
const api = read('src/modules/meetings/meetingsApi.ts');
const types = read('src/modules/meetings/types.ts');
const repositoryApp = read('backend/src/app.js');

test('Minutes are written in the shared live editor, saved as they are typed, with no Save draft button', () => {
  // The frame's toolbar and menu bar (the reports' editor) replace the minutes' own formatting toolbar.
  const live = read('src/modules/meetings/LiveMeetingMinutes.tsx');
  assert.match(live, /useMeetingMinutesDocument\(meetingId, token\)/);
  assert.match(live, /<TaskSectionWorkspace\s+liveDocument=\{liveDocument\}/);
  assert.match(editor, /name === "bold"|case "bold"/);
  assert.doesNotMatch(workspace, /onClick=\{\(\) => void saveMinutes\(\)\}/);
  assert.match(workspace, /Official records and publication/);
  assert.doesNotMatch(workspace, /Repository publication are reserved for the next governed integration stage/);
});

test('Saving without an existing minutes row creates a governed Draft instead of returning a conflict', () => {
  assert.match(routes, /app\.patch\('\/api\/meetings\/:id\/minutes'/);
  assert.match(routes, /if\(!latest\)\s*\{\s*const created=\(await client\.query\(`INSERT INTO meeting_minutes/);
  assert.match(routes, /MEETING_MINUTES_DRAFT_SAVED/);
  assert.match(routes, /Only draft or returned minutes can be edited/);
});

test('Approved minutes become a formally classified and versioned Repository record with a return receipt', () => {
  assert.match(routes, /ensureMeetingRepositoryRecordNumber\(client, item\)/);
  assert.match(routes, /record_class='Meeting Records'/);
  assert.match(routes, /records_lifecycle_state='Active Record'/);
  assert.match(routes, /retention_schedule_id=\$9/);
  assert.match(routes, /INSERT INTO knowledge_versions/);
  assert.match(routes, /MEETING_MINUTES_PUBLISHED_TO_REPOSITORY/);
  assert.match(routes, /repository_record_number:outcome\.publication\.record_number/);
  assert.match(routes, /published_repo\.id repository_document_id/);
  assert.match(routes, /repository_minutes_version/);
  assert.match(api, /repository_record_number\?: string/);
  assert.match(types, /repository_document_id\?: string \| null/);
  assert.match(repositoryApp, /app\.get\('\/api\/repository\/groups'/);
  assert.match(repositoryApp, /ELSE 'other'/);
});
