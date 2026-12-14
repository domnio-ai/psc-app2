import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const tsx = fs.readFileSync(
  "src/modules/assignments/components/TaskSectionWorkspace.tsx",
  "utf8",
);
const css = fs.readFileSync(
  "src/modules/report-builder/styles/report-builder-command-layout.css",
  "utf8",
);

test("command deck has tabs on row one and workflow/actions on row two", () => {
  assert.match(css, /grid-template-rows: 36px 40px !important/);
  assert.match(css, /"tabs tabs"\s*"workflow actions" !important/s);
});

test("tabs occupy the full first row", () => {
  assert.match(css, /grid-area: tabs !important/);
  assert.match(css, /width: 100% !important/);
});

test("submit workflow contract remains unchanged", () => {
  assert.match(tsx, /props\.onSubmitForReview\?\.\(\s*reviewerId,\s*reviewNote\.trim\(\),\s*latestValue/);
});
