import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const assignment = readFileSync("src/modules/assignments/components/AssignmentReportBuilder.tsx", "utf8");
const workspace = readFileSync("src/modules/assignments/components/TaskSectionWorkspace.tsx", "utf8");

test("shared report workspace treats an explicit false callback result as failure", () => {
  assert.match(workspace, /const result = await action\(currentEditorValue\(\)\);\s*if \(result === false\) throw new Error\(failureMessage\);/);
});