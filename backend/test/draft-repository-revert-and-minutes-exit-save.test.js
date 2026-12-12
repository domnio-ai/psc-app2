import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(__dirname,'../..');
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');

// Saving a draft whose content matches an earlier version used to insert a duplicate
// sha256_hash and fail the global knowledge_versions_hash_idx (HTTP 500 on Save draft).
test('private draft saves restore an identical earlier version instead of duplicating its hash',()=>{
  const src=read('backend/src/private-draft-repository.js');
  assert.match(src,/WHERE knowledge_id=\$1\s+AND sha256_hash=\$2/);
  // Two statements: clear the current version, then mark the earlier one current (one statement
  // flipping both rows can briefly hold two current versions, which the unique index refuses).
  assert.match(src,/SET is_current=FALSE WHERE knowledge_id=\$1 AND is_current=TRUE AND id<>\$2/);
  assert.match(src,/SET is_current=TRUE WHERE id=\$1/);
  assert.match(src,/restoredVersion: true/);
  const restore=src.indexOf('priorIdentical');
  const insert=src.indexOf('INSERT INTO knowledge_versions(');
  assert.ok(restore>0&&restore<insert,'the identical-version check must run before a new version is inserted');
});

test('research draft saves restore an identical earlier version instead of duplicating its hash',()=>{
  const src=read('backend/src/research-draft-repository.js');
  assert.match(src,/WHERE knowledge_id=\$1 AND sha256_hash=\$2/);
  assert.match(src,/SET is_current=FALSE WHERE knowledge_id=\$1 AND is_current=TRUE AND id<>\$2/);
  assert.match(src,/SET is_current=TRUE WHERE id=\$1/);
  assert.match(src,/restoredVersion:true/);
});

// Leaving Meetings through the sidebar unmounted the workspace without the unsaved-minutes
// guard, silently discarding the draft.
test('meeting minutes save unsaved drafts when the workspace unmounts and warn before unload',()=>{
  const ui=read('src/modules/meetings/MeetingsWorkspace.tsx');
  assert.match(ui,/pendingMinutesExitRef/);
  assert.match(ui,/addEventListener\("beforeunload"/);
  assert.match(ui,/pending\?\.dirty && pending\.editable && pending\.content\.trim\(\)/);
  assert.match(ui,/meetingsApi\.saveMinutes\(pending\.token, pending\.meetingId, pending\.content\)/);
});
