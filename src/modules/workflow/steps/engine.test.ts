import test from "node:test";
import assert from "node:assert/strict";
import { deriveStepFlow, moveOnState, needsMe, nextActionFor } from "./engine.ts";
import type { StepCheck, StepDefinition } from "./types.ts";

type Facts = { a: boolean; b: boolean; submitted: boolean; owner: string; reviewer: string };
type Key = "one" | "two" | "three";
const check = (id: string, ok: boolean, level: StepCheck["level"] = "block"): StepCheck => ({ id, level, ok, label: `Fix ${id}` });

const defs: StepDefinition<Key, Facts>[] = [
  { key: "one", label: "One", unlockHint: "First", checks: (f) => [check("a", f.a), check("a-soft", false, "warn")], actors: (f) => [f.owner], waitingLabel: () => "Waiting for owner" },
  { key: "two", label: "Two", unlockHint: "After one", checks: (f) => [check("b", f.b)], statusDone: (f) => f.submitted, actors: (f) => [f.owner], waitingLabel: () => "Waiting for owner to submit" },
  { key: "three", label: "Three", unlockHint: "After two", checks: () => [], actors: (f) => [f.reviewer], waitingLabel: () => "Waiting for the reviewer" },
];
const base: Facts = { a: true, b: true, submitted: false, owner: "u-owner", reviewer: "u-rev" };

test("first not-done step is current", () => {
  const flow = deriveStepFlow(defs, { ...base, a: false }, { statusStep: null });
  assert.equal(flow.current, "one");
  assert.deepEqual(flow.steps.map((s) => s.state), ["current", "upcoming", "upcoming"]);
  assert.deepEqual(flow.steps.map((s) => s.hint), ["You are here", "After one", "After two"]);
  // A status-driven step is not done until its status says so, even with checks met.
  const later = deriveStepFlow(defs, base, { statusStep: null });
  assert.equal(later.current, "two");
  assert.equal(later.steps[0].hint, "Done");
});

test("status wins: statusStep skips failed setup and carries them as warn with prefix", () => {
  const flow = deriveStepFlow(defs, { ...base, a: false, b: false }, { statusStep: "three" });
  assert.equal(flow.current, "three");
  assert.deepEqual(flow.steps.map((s) => s.state), ["done", "done", "current"]);
  assert.deepEqual(flow.carried.map((c) => [c.id, c.level, c.label]), [
    ["a", "warn", "From an earlier step: Fix a"],
    ["b", "warn", "From an earlier step: Fix b"],
  ]);
});

test("moveOnState: block → canMove false; only warn → label anyway; all ok → label move", () => {
  const blocked = moveOnState([check("x", false), check("y", false, "warn"), check("z", true)]);
  assert.equal(blocked.canMove, false);
  assert.deepEqual([blocked.blocking.length, blocked.warnings.length, blocked.done.length], [1, 1, 1]);
  const warnOnly = moveOnState([check("y", false, "warn"), check("z", true)]);
  assert.equal(warnOnly.canMove, true);
  assert.equal(warnOnly.label, "anyway");
  const clear = moveOnState([check("z", true)]);
  assert.equal(clear.canMove, true);
  assert.equal(clear.label, "move");
});

test("nextAction for non-actor: mine false, waitingLabel set", () => {
  const facts = { ...base, a: false };
  const flow = deriveStepFlow(defs, facts, { statusStep: null });
  const mine = nextActionFor(defs, flow, facts, "u-owner");
  assert.equal(mine.mine, true);
  assert.equal(mine.waitingLabel, null);
  assert.deepEqual(mine.missing.map((c) => c.id), ["a", "a-soft"]);
  const other = nextActionFor(defs, flow, facts, "u-rev");
  assert.equal(other.mine, false);
  assert.equal(other.waitingLabel, "Waiting for owner");
});

test("needsMe true only for current-step actors", () => {
  const facts = { ...base, submitted: true };
  const flow = deriveStepFlow(defs, facts, { statusStep: null });
  assert.equal(flow.current, "three");
  assert.equal(needsMe(defs, flow, facts, "u-rev"), true);
  assert.equal(needsMe(defs, flow, facts, "u-owner"), false);
});

test("needsMe false once the last step is done", () => {
  const doneDefs = defs.map((d) => (d.key === "three" ? { ...d, statusDone: () => true } : d));
  const facts = { ...base, submitted: true };
  const flow = deriveStepFlow(doneDefs, facts, { statusStep: null });
  assert.equal(flow.steps[2].state, "done");
  assert.equal(needsMe(doneDefs, flow, facts, "u-rev"), false);
});

test("returned flag marks the named step", () => {
  const flow = deriveStepFlow(defs, base, { statusStep: null, returned: "two", blocked: "two" });
  const two = flow.steps.find((s) => s.key === "two")!;
  assert.equal(two.returned, true);
  assert.equal(two.blocked, true);
  assert.equal(flow.steps[0].returned, false);
});

test("the step just passed keeps its unmet amber items in the Next step card", () => {
  const flow = deriveStepFlow(defs, base, { statusStep: null });
  assert.equal(flow.current, "two");
  const next = nextActionFor(defs, flow, base, "u-owner");
  const soft = next.missing.find((c) => c.id === "a-soft");
  assert.ok(soft, "a-soft is listed");
  assert.equal(soft!.level, "warn");
  assert.equal(soft!.label, "From One: Fix a-soft");
});

test("only the step just passed is listed, not older ones", () => {
  const done = { ...base, submitted: true };
  const flow = deriveStepFlow(defs, done, { statusStep: "three" });
  assert.equal(nextActionFor(defs, flow, done, "u-rev").missing.some((c) => c.id === "a-soft"), false);
});

test("forViewer: someone who can fix the setup acts, and fixes the viewer can't use are dropped", async () => {
  const { forViewer } = await import("./engine.ts");
  const flow = deriveStepFlow(defs, { ...base, a: false }, { statusStep: null });
  const asReviewer = nextActionFor(defs, flow, { ...base, a: false }, "u-rev");
  assert.equal(asReviewer.mine, false);
  assert.equal(forViewer(asReviewer, { actsAnyway: true }).mine, true);
  assert.equal(forViewer(asReviewer, { actsAnyway: true }).waitingLabel, null);
  const withFix = { ...asReviewer, mine: true, missing: [{ ...check("a", false), fix: { action: "edit-a", label: "Fix a" } }, { ...check("c", false), fix: { action: "open-c", label: "Fix c" } }] };
  const trimmed = forViewer(withFix, { cannotFix: ["edit-a"] });
  assert.equal(trimmed.missing[0].fix, undefined);
  assert.equal(trimmed.missing[1].fix?.action, "open-c");
});
