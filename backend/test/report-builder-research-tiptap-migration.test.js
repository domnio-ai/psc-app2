import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("Research Report Builder uses the current Lexical editor", () => {
  const app = read("src/App.tsx");
  const frame = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
  assert.match(app, /const TaskSectionWorkspace = lazy\(\(\) => import\("\.\/modules\/assignments\/components\/TaskSectionWorkspace"\)\)/);
  assert.match(app, /const LiveResearchReport = lazy\(\(\) => import\("\.\/modules\/research\/components\/LiveResearchReport"\)\)/);
  assert.match(read("src/modules/research/components/LiveResearchReport.tsx"), /workspaceVariant="research-report"/);
  assert.match(frame, /<App2LexicalReportEditor/);
  assert.doesNotMatch(frame, /document\.execCommand/);
});

test("Research section HTML persistence and approval lock are preserved", () => {
  const app = read("src/App.tsx");
  const frame = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
  assert.match(frame, /const currentEditorValue = \(\): string =>/);
  assert.match(read("src/modules/research/components/LiveResearchReport.tsx"), /isEditable=\{editable\}/);
  assert.match(app, /\{!researchReportIsLocked && researchSectionWorkspaceMode && user && \(/);
});

test("Research ribbon uses the current Lexical command bridge", () => {
  const research = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
  const editor = read("src/modules/report-editor/App2LexicalReportEditor.tsx");
  assert.match(research, /reportEditorRef\.current\?\.executeCommand\(name, argument\)/);
  assert.match(editor, /executeCommand:\s*\(name, argument\)/);
  for (const command of ["createLink", "unlink", "removeFormat"]) {
    assert.match(editor, new RegExp(command));
  }
  assert.match(editor, /case "blockquote"|blockquote/i);
  assert.match(editor, /setFormat|formatBlock|paragraph/i);
});

test("Assignment and Task shared workspace is not duplicated in Research", () => {
  const research = read(
    "src/modules/research/components/ResearchReportBuilderPanel.tsx",
  );

  assert.doesNotMatch(research, /TaskSectionWorkspace/);
  assert.match(research, /ResearchReferencePanel/);
  assert.match(research, /FelixAdvicePanel/);
  assert.match(research, /reviewerOptions/);
  assert.match(research, /saveResearchSectionStatus/);
});


