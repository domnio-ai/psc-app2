// The report editor's frame (Google Docs style), the same for task, assignment and research
// reports: one slim top bar with the people on the report, one toolbar row, the outline with the
// template beside a centred page. Replaces the ribbon tabs, the governance strip and the second
// header of earlier builder versions.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");
const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
const css = read("src/modules/report-builder/styles/doc-editor-frame.css");

test("one frame for every report: top bar, one toolbar row, outline and page", () => {
  assert.match(workspace, /className="doc-topbar"/);
  assert.match(workspace, /<nav className="doc-tools" aria-label="Formatting">/);
  assert.match(workspace, /className="doc-toc"/);
  assert.match(workspace, /section-workspace-shell doc-shell/);
  // No variant-specific chrome: the frame is not chosen by workspaceVariant.
  assert.doesNotMatch(workspace, /className="doc-topbar"[^>]*workspaceVariant/);
  assert.match(css, /flex-wrap: nowrap !important/);
});

test("the ribbon tabs, governance strip and repeated header are gone", () => {
  assert.doesNotMatch(workspace, /ribbon-tabs/);
  assert.doesNotMatch(workspace, /activeRibbonTab/);
  assert.doesNotMatch(workspace, /task-report-governance-bar/);
  assert.doesNotMatch(workspace, /TASK REPORT · EDITING DOCUMENT/);
  assert.doesNotMatch(workspace, /section-workspace-state/);
  assert.doesNotMatch(workspace, /report-footer-cancel/);
});

test("the top bar shows the people on the report and who is online", () => {
  assert.match(workspace, /aria-label="People on this report"/);
  assert.match(workspace, /data-presence=\{person\.presence\}/);
  assert.match(workspace, /`\$\{onlineCount\} online`/);
  assert.match(workspace, /onPeersChange=\{setLivePeers\}/);
  assert.match(read("src/modules/tasks/TaskReportSectionPanel.tsx"), /people=\{people\}/);
  assert.match(read("src/App.tsx"), /people=\{taskReportPeople\(selectedAssignmentTask, selectedAssignmentRecord\?\.members\)\}/);
});

test("the outline shows who is in each section and holds the template", () => {
  assert.match(workspace, /livePeers\.filter\(\(peer\) => peer\.sectionId === section\.id\)/);
  assert.match(workspace, /aria-label="Document template"/);
  assert.match(workspace, /aria-label="Report structure template"/);
  assert.match(read("src/modules/live-document/LiveDocumentEditor.tsx"), /function peerSections\(/);
});

test("the toolbar keeps the editor's commands in one row; a menu bar holds the rest", () => {
  for (const label of ["Undo", "Redo", "Text style", "Bold", "Italic", "Underline", "Link", "Bulleted list", "Numbered list", "Insert image", "Table", "Find and replace"]) {
    assert.match(workspace, new RegExp(`aria-label="${label}"`));
  }
  assert.doesNotMatch(workspace, /aria-label="More"/);
  assert.match(workspace, /<nav className="doc-menubar" aria-label="Menu">/);
  for (const menu of ['"file", "File"', '"edit", "Edit"', '"view", "View"', '"insert", "Insert"', '"format", "Format"', '"tools", "Tools"']) {
    assert.ok(workspace.includes(`[${menu}, [`), menu);
  }
  for (const item of ["Download as Word (.docx)", "Download as PDF", "Print", "Version history", "Find and replace", "Citation", "Full screen"]) {
    assert.ok(workspace.includes(`"${item}"`), item);
  }
});

test("Submit stays visible and readable when blocked, with the reason", () => {
  assert.match(workspace, /className="report-action-submit primary"/);
  assert.match(workspace, /aria-disabled=\{submissionBlockers\.length > 0\}/);
  assert.match(workspace, /title=\{submissionBlockers\.length \? submissionBlockerMessage/);
  assert.match(css, /\[aria-disabled="true"\]/);
  // Without a reviewer, Submit opens the people panel where the reviewer is chosen.
  assert.match(workspace, /if \(!reviewerId\) setPeopleOpen\(true\)/);
});

test("the save status does not flicker while typing", () => {
  const status = read("src/modules/live-document/ConnectionStatus.tsx");
  const editor = read("src/modules/live-document/LiveDocumentEditor.tsx");
  assert.match(status, /export function useSteadyStatus/);
  assert.match(editor, /const shownStatus = useSteadyStatus\(status\)/);
  // Submit still checks the exact status, not the steadied one.
  assert.match(editor, /statusRef\.current = status;/);
});
