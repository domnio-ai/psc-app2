import type { NextAction, StepCheck, StepDefinition, StepFlow, StepView } from "./types.ts";

export const CARRIED_PREFIX = "From an earlier step: ";

const blocksMet = (checks: StepCheck[]) => checks.every((check) => check.ok || check.level !== "block");

/**
 * Works out the step bar from the facts. A step is done when its block checks are met and, for a
 * status-driven step, its status says so. Status wins: every step before `statusStep` is done, and
 * its unmet block checks are carried as warnings. The current step is the first step not done.
 */
export function deriveStepFlow<K extends string, F>(
  defs: StepDefinition<K, F>[],
  facts: F,
  opts: { statusStep: K | null; returned?: K | null; blocked?: K | null },
): StepFlow<K> {
  const statusIndex = opts.statusStep === null ? -1 : defs.findIndex((def) => def.key === opts.statusStep);
  const carried: StepCheck[] = [];
  let previousDone = true;
  const evaluated = defs.map((def, index) => {
    const checks = def.checks(facts);
    if (index < statusIndex) {
      for (const check of checks) {
        if (!check.ok && check.level === "block") carried.push({ ...check, level: "warn", label: `${CARRIED_PREFIX}${check.label}` });
      }
      return { def, checks, done: true };
    }
    // Steps finish in order, and the last step is finished only when the status says so.
    const isLast = index === defs.length - 1;
    const statusOk = def.statusDone ? def.statusDone(facts) : !isLast;
    const done = previousDone && blocksMet(checks) && statusOk;
    previousDone = done;
    return { def, checks, done };
  });
  const firstOpen = evaluated.findIndex((step) => !step.done);
  const currentIndex = firstOpen === -1 ? defs.length - 1 : firstOpen;
  const steps: StepView<K>[] = evaluated.map(({ def, checks, done }, index) => {
    const state = done ? "done" : index === currentIndex ? "current" : "upcoming";
    return {
      key: def.key,
      label: def.label,
      state,
      hint: state === "done" ? "Done" : state === "current" ? "You are here" : def.unlockHint,
      checks,
      returned: opts.returned === def.key,
      blocked: opts.blocked === def.key,
    };
  });
  return { steps, current: defs[currentIndex].key, carried };
}

/** What the "Before you move on" dialog shows for a step's checks. */
export function moveOnState(checks: StepCheck[]) {
  const blocking = checks.filter((check) => !check.ok && check.level === "block");
  const warnings = checks.filter((check) => !check.ok && check.level === "warn");
  const done = checks.filter((check) => check.ok);
  return {
    canMove: blocking.length === 0,
    label: (warnings.length > 0 ? "anyway" : "move") as "move" | "anyway",
    blocking,
    warnings,
    done,
  };
}

const currentDef = <K extends string, F>(defs: StepDefinition<K, F>[], flow: StepFlow<K>) =>
  defs.find((def) => def.key === flow.current)!;

const lastStepDone = <K extends string>(flow: StepFlow<K>) => flow.steps[flow.steps.length - 1].state === "done";

/** The Next step card, phrased for the viewer. */
export function nextActionFor<K extends string, F>(
  defs: StepDefinition<K, F>[],
  flow: StepFlow<K>,
  facts: F,
  viewerId: string,
): NextAction {
  const def = currentDef(defs, flow);
  const view = flow.steps.find((step) => step.key === flow.current)!;
  const unmet = view.checks.filter((check) => !check.ok);
  // A step with only amber gaps is done and passed at once; its gaps stay visible on the next
  // step's card as "Worth checking", so they are seen before the record moves further on.
  const index = flow.steps.findIndex((step) => step.key === flow.current);
  const justPassed = index > 0 && flow.steps[index - 1].state === "done" ? flow.steps[index - 1] : null;
  const passedWarnings = justPassed && !lastStepDone(flow)
    ? justPassed.checks
      .filter((c) => !c.ok && c.level === "warn")
      .map((c) => ({ ...c, label: `From ${justPassed.label}: ${c.label}` }))
    : [];
  const missing = [...unmet.filter((c) => c.level === "block"), ...unmet.filter((c) => c.level === "warn"), ...passedWarnings, ...flow.carried];
  const mine = !lastStepDone(flow) && def.actors(facts).includes(viewerId);
  return {
    title: view.label,
    missing,
    mine,
    waitingLabel: mine || lastStepDone(flow) ? null : def.waitingLabel(facts),
  };
}

/** True when the record's current action belongs to the viewer (the lists' "Needs me"). */
export function needsMe<K extends string, F>(
  defs: StepDefinition<K, F>[],
  flow: StepFlow<K>,
  facts: F,
  viewerId: string,
): boolean {
  if (lastStepDone(flow)) return false;
  return currentDef(defs, flow).actors(facts).includes(viewerId);
}

/** Adjusts the Next step card for what the viewer can do: `actsAnyway` lets someone who is not the
 *  step's actor act (a manager setting a missing owner); `cannotFix` drops fix links whose action
 *  the viewer has no right to use, so nobody is sent to a control that refuses them. */
export function forViewer(next: NextAction, opts: { actsAnyway?: boolean; cannotFix?: string[] }): NextAction {
  const mine = next.mine || Boolean(opts.actsAnyway);
  const cannot = new Set(opts.cannotFix || []);
  const missing = next.missing.map((check) => (check.fix?.action && cannot.has(check.fix.action) ? { ...check, fix: undefined } : check));
  return { ...next, mine, waitingLabel: mine ? null : next.waitingLabel, missing };
}
