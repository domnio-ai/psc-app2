import type { AssignmentStepKey } from "../../workflow/steps/assignmentSteps.ts";

const STEPS: AssignmentStepKey[] = ["brief", "team", "tasks", "report", "review", "close"];

/** /assignments/:id/<slug>: a step, or an old tab address (overview, evidence, reports, activity). */
export function assignmentStepFromSlug(slug: string): { step: AssignmentStepKey | null; activity: boolean } {
  const value = slug.toLowerCase();
  if ((STEPS as string[]).includes(value)) return { step: value as AssignmentStepKey, activity: false };
  if (value === "evidence") return { step: "brief", activity: false };
  if (value === "reports") return { step: "report", activity: false };
  return { step: null, activity: value === "activity" };
}

/** The data refresh a step needs (the old workspace tab loaders). */
export function assignmentStepTab(step: AssignmentStepKey): "Overview" | "Documents" | "Reports" {
  if (step === "brief") return "Documents";
  if (step === "team" || step === "tasks") return "Overview";
  return "Reports";
}
