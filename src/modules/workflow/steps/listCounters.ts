import type { StepFlow } from "./types.ts";

/** A record is finished when every step is done. */
export const flowDone = (flow: StepFlow<string>) => flow.steps.every((step) => step.state === "done");

/** The three list counters (spec 5.4). Overdue can overlap the other two; finished records count nowhere. */
export function listCounters<T>(
  rows: T[],
  flowOf: (row: T) => { flow: StepFlow<string>; needsMe: boolean; overdue: boolean },
): { needsMe: number; inProgress: number; overdue: number } {
  const counts = { needsMe: 0, inProgress: 0, overdue: 0 };
  for (const row of rows) {
    const { flow, needsMe, overdue } = flowOf(row);
    if (flowDone(flow)) continue;
    if (needsMe) counts.needsMe += 1;
    else counts.inProgress += 1;
    if (overdue) counts.overdue += 1;
  }
  return counts;
}
