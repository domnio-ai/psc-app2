import test from "node:test";
import assert from "node:assert/strict";
import type { ApiAssignment, ApiAssignmentTask } from "../../../api";
import { assignmentsForScope, tasksForView } from "./workScopeRows.ts";

const assignment = (id: string, memberIds: string[]) => ({ id, members: memberIds.map((m) => ({ id: m, name: m, role: "Member" })) }) as unknown as ApiAssignment;

test("My work keeps only the assignments the person is on; Manage team keeps all", () => {
  const rows = [assignment("a1", ["me", "x"]), assignment("a2", ["x"])];
  assert.deepEqual(assignmentsForScope(rows, "mine", "me").map((a) => a.id), ["a1"]);
  assert.deepEqual(assignmentsForScope(rows, "team", "me").map((a) => a.id), ["a1", "a2"]);
});

const task = (id: string, owner: string, reviewer: string) => ({ id, owner_id: owner, reviewer_id: reviewer }) as ApiAssignmentTask;

test("each task tab holds the tasks its counters count", () => {
  const rows = [task("own", "me", "r"), task("review", "o", "me"), task("team", "o", "r")];
  const ids = (view: Parameters<typeof tasksForView>[1]) => tasksForView(rows, view, "me").map((t) => t.id);
  assert.deepEqual(ids("My Tasks"), ["own"]);
  assert.deepEqual(ids("For Review"), ["review"]);
  assert.deepEqual(ids("Team Scope"), ["review", "team"]);
  assert.deepEqual(ids("All Permitted"), ["own", "review", "team"]);
});
