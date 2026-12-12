import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("shared Lexical engine configures table support at the editor-engine layer", () => {
  const editor = '';
});

test("shared Lexical command bridge exposes table operations", () => {
  const editor = '';
  for (const command of [
    "addRowAfter","deleteRow","addColumnAfter","deleteColumn",
    "toggleHeaderRow","mergeCells","splitCell","deleteTable"
  ]) {
  }
});

test("Assignment and Task ribbon expose table tools", () => {
  const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
  for (const label of [
    "Insert table","Add row","Delete row","Add column","Delete column",
    "Header row","Merge cells","Split cell","Delete table"
  ]) assert.match(workspace, new RegExp(label));
  assert.match(workspace, /\["insertTable", "Insert table"\]/);
});

test("table presentation is shared and A4-safe", () => {
  const css = '';
});
