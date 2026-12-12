import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("shared report catalog owns governed template classification", () => {
  const source = read("src/modules/report-builder/services/reportCatalog.ts");
  assert.match(source, /assignmentReportTemplates/);
  assert.match(source, /taskReportTemplates/);
  assert.match(source, /researchReportTemplates/);
  assert.match(source, /toResearchTemplateLibrary/);
  assert.match(source, /normalizeReviewerOptions/);
});

test("research templates retain a safe built-in fallback", () => {
  const app = read("src/App.tsx");
  assert.match(
    app,
    /toResearchTemplateLibrary\(\s*builderTemplates,\s*BUILT_IN_RESEARCH_REPORT_TEMPLATES/,
  );
});


test("research template fallback accepts readonly built-in catalogues", () => {
  const source = read("src/modules/report-builder/services/reportCatalog.ts");
  assert.match(source, /ResearchTemplateLibrarySource = ReadonlyArray<ResearchTemplateLibraryItem>/);
  assert.match(source, /fallback:\s*ResearchTemplateLibrarySource/);
});
