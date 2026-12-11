import type { ResearchStepKey } from "../../workflow/steps/researchSteps.ts";

export type ResearchTab = "Overview" | "Work" | "Resources" | "Report" | "Review" | "Activity";

/** The step an old research tab (or address) opens. Overview and Activity open the current step. */
export function researchStepForTab(tab: ResearchTab, current: ResearchStepKey): ResearchStepKey {
  switch (tab) {
    case "Work": return "plan";
    case "Resources": return "evidence";
    case "Report": return "report";
    case "Review": return current === "publish" ? "publish" : "review";
    default: return current;
  }
}

/** The existing tab content each step shows. */
export function researchTabForStep(step: ResearchStepKey): ResearchTab {
  return ({ brief: "Overview", plan: "Work", evidence: "Resources", report: "Report", review: "Review", publish: "Review" } as const)[step];
}
