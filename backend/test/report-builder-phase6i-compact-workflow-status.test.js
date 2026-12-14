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

test("legacy readiness contract does not consume layout space", () => {
  assert.match(css, /\.report-readiness-contract/);
  assert.match(css, /position: absolute !important/);
  assert.match(css, /clip-path: inset\(50%\) !important/);
});

test("reviewer note submit controls remain present", () => {
  assert.match(tsx, /Select reviewer/);
  assert.match(tsx, /Note to the reviewer/);
  assert.match(tsx, /Submit to Reviewer/);
});

test("submission action contract is unchanged", () => {
  assert.match(tsx, /props\.onSubmitForReview\?\.\(\s*reviewerId,\s*reviewNote\.trim\(\),\s*latestValue/);
});
