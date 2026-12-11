// Step workspaces: the shared vocabulary of the step rules (spec 2026-12-11, section 5).

/** "block" (red) stops a move to the next step; "warn" (amber) only warns. */
export type CheckLevel = "block" | "warn";

/** Where a check is fixed: a step to open, and/or an action id the page maps to a handler
 *  ("edit-brief", "open-task:<id>", "add-member" …). */
/** `field`: the label of the form field the fix is about, so the editor opens with the cursor in it. */
export type StepFix = { step?: string; action?: string; field?: string; label: string };

export type StepCheck = { id: string; level: CheckLevel; ok: boolean; label: string; fix?: StepFix };

export type StepState = "done" | "current" | "upcoming";

export type StepDefinition<K extends string, F> = {
  key: K;
  label: string;
  /** Shown on an upcoming step: what unlocks it ("After the team"). */
  unlockHint: string;
  checks: (facts: F) => StepCheck[];
  /** Status-driven steps only: the record's status says this step is finished. */
  statusDone?: (facts: F) => boolean;
  /** User ids whose action this step waits on. */
  actors: (facts: F) => string[];
  /** What a non-actor is told ("Waiting for Dr. A. Otieno to review"). */
  waitingLabel: (facts: F) => string;
};

export type StepView<K extends string> = {
  key: K;
  label: string;
  state: StepState;
  hint: string;
  checks: StepCheck[];
  returned: boolean;
  blocked: boolean;
};

export type StepFlow<K extends string> = {
  steps: StepView<K>[];
  current: K;
  /** Unmet block checks of steps the status has already passed, carried as warnings. */
  carried: StepCheck[];
};

export type NextAction = {
  title: string;
  /** The current step's unmet checks (blocks first), plus carried gaps. */
  missing: StepCheck[];
  mine: boolean;
  waitingLabel: string | null;
};
