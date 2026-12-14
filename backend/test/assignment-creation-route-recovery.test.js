import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("src/App.tsx", "utf8");

test("opening an assignment synchronizes route to its step", () => {
  // The step page keeps /assignments/<id>/<step> (or /activity) in the address bar.
  assert.match(
    app,
    /`\/assignments\/\$\{selectedAssignmentId\}\/\$\{assignmentActivityOpen \? "activity" : assignmentStep \|\|/,
  );
});

test("assignment step changes synchronize browser route", () => {
  assert.match(app, /onStepChange=\{\(step\) => \{\s*setAssignmentStep\(step\);/);
  assert.match(app, /\[selectedAssignmentId, selectedAssignment, assignmentWorkspaceTab, assignmentStep, assignmentActivityOpen,/);
});

test("new internal assignment still opens through openAssignmentDetails", () => {
  assert.match(
    app,
    /await openAssignmentDetails\(created\);\s*setAssignmentWorkspaceTab\("Overview"\)/s,
  );
});

test("assignment creation API remains unchanged", () => {
  assert.match(app, /await api\.createAssignment\(/);
});
