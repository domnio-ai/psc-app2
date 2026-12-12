import test from "node:test";
import assert from "node:assert/strict";
import { sentBackNote } from "./reviewNote.ts";

test("changes requested shows the reviewer's words", () => {
  assert.equal(sentBackNote("Changes Requested", "Add the county table.", "Grace"), "Grace asked for changes: \u201cAdd the county table.\u201d Revise the report and submit it again.");
});

test("without a comment it still says what to do", () => {
  assert.equal(sentBackNote("Changes Requested", "  ", ""), "The reviewer asked for changes. Revise the report and submit it again.");
});

test("a rejection shows the reason", () => {
  assert.equal(sentBackNote("Rejected", "Out of scope.", "Grace"), "Grace rejected the report: \u201cOut of scope.\u201d");
});

test("any other status gives no note", () => {
  assert.equal(sentBackNote("Submitted", "x", "Grace"), "");
  assert.equal(sentBackNote(null, "x", "Grace"), "");
});
