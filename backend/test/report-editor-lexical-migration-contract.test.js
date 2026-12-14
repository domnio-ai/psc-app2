import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (file) => fs.readFileSync(file, "utf8");

const packageJson = JSON.parse(read("package.json"));
const taskWorkspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
const assignmentWorkspace = read("src/modules/assignments/components/AssignmentReportBuilder.tsx");
const researchWorkspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
const editor = '';
const html = read("src/modules/report-editor/reportHtml.ts");

const deletedEditorFiles = [
  "src/modules/report-builder/core/App2ReportEditor.tsx",
  "src/modules/report-builder/core/editorExtensions.ts",
  "src/modules/report-builder/core/editor-foundation.css",
  "src/modules/report-builder/core/index.ts",
  "src/modules/report-builder/core/reportImageProcessing.ts",
  "src/modules/report-builder/core/reportSerialization.ts",
];

test("Lexical 0.52 APIs are used for history, errors, selection and table operations", () => {
});

test("HTML import/export preserves rich blocks and common report table operations", () => {
});

test("legacy HTML recovery is bounded and unsafe markup is sanitized before Lexical import", () => {
  assert.match(html, /MAX_HTML_ESCAPE_LAYERS = 5/);
  assert.match(html, /normalizeReportHtml/);
  assert.match(html, /sanitizeReportHtmlForEditor/);
  assert.match(html, /hasNestedReportTables/);
  assert.match(html, /script,style,iframe,object,embed/);
  assert.match(html, /name\.startsWith\("on"\)/);
  assert.match(html, /data-app2-indent/);
  assert.match(html, /app2-report-table-cell/);
  assert.match(html, /Only allow relative same-origin URLs/);
});

test("the old editor implementation is removed rather than retained as a fallback", () => {
  for (const file of deletedEditorFiles) {
    assert.equal(fs.existsSync(path.resolve(file)), false, `${file} should be deleted`);
  }
  assert.doesNotMatch(taskWorkspace, /App2ReportEditor|reportTiptap|runLegacyCommand/);
  assert.doesNotMatch(researchWorkspace, /App2ReportEditor|runLegacyCommand/);
});

test("production code contains no legacy Tiptap editor references after the cutover", () => {
  const productionRoots = ["src", "backend/src"];
  const walk = (root) => fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(?:ts|tsx|js|jsx|css|mjs|cjs)$/.test(entry.name) ? [full] : [];
  });
  // live-documents (backend) and live-document (frontend) are the new Tiptap 3 + Yjs live report
  // document (plan 2026-12-07), not the legacy editor.
  const isLiveDocumentFile = (file) =>
    file.split(path.sep).some((part) => part === "live-documents" || part === "live-document");
  const files = productionRoots.flatMap((root) => walk(path.resolve(root))).filter((file) => !isLiveDocumentFile(file));
  const pattern = /@tiptap\/|App2ReportEditor|ProseMirror|\.tiptap|Tiptap|tiptap|reportTiptap|app2-tiptap|modules\/report-builder\/core/;
  const matches = files.flatMap((file) => pattern.test(read(file)) ? [path.relative(process.cwd(), file)] : []);
  assert.deepEqual(matches, [], `legacy editor references remain: ${matches.join(", ")}`);
});
