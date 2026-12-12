import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

test("font sizes are applied in points, as in Word", () => {
  const editor = '';
  const workspace = read("src/modules/assignments/components/TaskSectionWorkspace.tsx");
});
