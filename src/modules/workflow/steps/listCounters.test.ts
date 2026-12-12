import { test } from "node:test";
import assert from "node:assert/strict";
import { listCounters } from "./listCounters.ts";
import type { StepFlow } from "./types.ts";

const flow = (done: boolean): StepFlow<string> => ({
  steps: [{ key: "a", label: "A", state: done ? "done" : "current", hint: "", checks: [], returned: false, blocked: false }],
  current: "a",
  carried: [],
});

test("counts needs me, in progress and overdue", () => {
  const rows = [
    { flow: flow(false), needsMe: true, overdue: false },
    { flow: flow(false), needsMe: false, overdue: true },
    { flow: flow(true), needsMe: false, overdue: false },
  ];
  assert.deepEqual(listCounters(rows, (row) => row), { needsMe: 1, inProgress: 1, overdue: 1 });
});

test("a finished record is never overdue or needing me", () => {
  assert.deepEqual(listCounters([{ flow: flow(true), needsMe: true, overdue: true }], (row) => row), { needsMe: 0, inProgress: 0, overdue: 0 });
});
