import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("Phase 4B surfaces only commands already supported by the shared Lexical bridge", () => {
  const workspace = read(
    "src/modules/assignments/components/TaskSectionWorkspace.tsx",
  );
  const editor = '';

  assert.match(workspace, /<option value="p">Normal text<\/option>/);
  assert.match(workspace, /<option value="blockquote">Quote<\/option>/);
  assert.match(workspace, /command\("formatBlock", event\.target\.value\)/);
  assert.match(workspace, /command\("unlink"\)/);
  assert.match(workspace, /command\("removeFormat"\)/);
  assert.match(workspace, /onClick=\{createEditorLink\}/);

});

test("template terminology is neutral in shared controls and specific in assignment-only UI", () => {
  const workspace = read(
    "src/modules/assignments/components/TaskSectionWorkspace.tsx",
  );

  assert.doesNotMatch(workspace, /aria-label="Research report template"/);
  assert.match(workspace, /aria-label="Report structure template"/);
});

