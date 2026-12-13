import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("Assignment and Task derive submission readiness from existing props only", () => {
  const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");

  assert.match(workspace, /const selectedReviewer = props\.reviewerOptions\?\.find/);
  assert.match(workspace, /const submissionBlockers = \[/);
  assert.match(workspace, /remainingSectionCount/);
  assert.match(workspace, /No eligible reviewer is currently available/);
  assert.match(workspace, /Wait for the current operation to finish/);
});

test("Submit button title explains the actual first blocker", () => {
  const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");

  assert.match(
    workspace,
    /title=\{\s*submissionBlockers\.length\s*\?\s*submissionBlockerMessage/s,
  );
  assert.match(workspace, /reviewerId[\s\S]*submissionReady|submissionReady[\s\S]*reviewerId/s);
});

// 13 Dec 2026: the outline became one list; each row shows the section's status and words and opens it.
test("Research outline shows each section's status and content and opens it, without changing workflow", () => {
  const research = read("src/modules/research/components/ResearchReportBuilderPanel.tsx");

  assert.match(research, /Report outline/);
  assert.match(research, /research-outline-status">\{section\.status\}/);
  assert.match(research, /wordCount\(section\.content\)/);
  assert.match(research, /Nothing written yet/);
  assert.match(research, /section\.status === "Approved"/);
  assert.match(research, /onOpenSectionReview\(\)/);
  assert.match(research, /onOpenSectionEditor\(section\)/);
  assert.match(research, /onGoToReview/);
});

test("Phase 4F preserves existing reviewer and submission actions", () => {
  const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
  const research = read("src/modules/research/components/ResearchReportBuilderPanel.tsx");

  assert.match(workspace, /props\.onSubmitForReview\?\.\(\s*reviewerId,\s*reviewNote\.trim\(\),\s*latestValue/);
  assert.match(research, /onGoToReview/);
  assert.doesNotMatch(workspace, /document\.execCommand/);
  assert.doesNotMatch(research, /document\.execCommand/);
});

