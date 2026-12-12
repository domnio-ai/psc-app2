import type { ApiAssignment, ApiAssignmentTask, AssignmentListCounts, ResearchListCounts, ResearchProject } from "../../../api";
import { assignmentFacts, assignmentFlow, assignmentStepDefs } from "./assignmentSteps.ts";
import { needsMe } from "./engine.ts";
import { flowDone } from "./listCounters.ts";
import { researchFacts, researchFlow, researchStepDefs } from "./researchSteps.ts";
import { taskFacts, taskFlow, taskStepDefs } from "./taskSteps.ts";
import type { StepFlow } from "./types.ts";

export type ListRowState = { flow: StepFlow<string>; needsMe: boolean; overdue: boolean; done: boolean };

const pastDue = (due: string | null | undefined, today: string) => Boolean(due && String(due).slice(0, 10) < today);
const todayText = () => new Date().toISOString().slice(0, 10);

export function assignmentRowState(row: ApiAssignment & Partial<AssignmentListCounts>, viewerId: string, today = todayText()): ListRowState {
  const facts = assignmentFacts(row as ApiAssignment & AssignmentListCounts, null);
  const flow = assignmentFlow(facts);
  const done = flowDone(flow);
  return { flow, done, needsMe: needsMe(assignmentStepDefs, flow, facts, viewerId), overdue: !done && pastDue(row.due_date, today) };
}

export function taskRowState(row: ApiAssignmentTask, viewerId: string, today = todayText()): ListRowState {
  const facts = taskFacts(row);
  const flow = taskFlow(facts);
  const done = flowDone(flow);
  return { flow, done, needsMe: needsMe(taskStepDefs, flow, facts, viewerId), overdue: !done && pastDue(row.due_date, today) };
}

export function researchRowState(row: ResearchProject & Partial<ResearchListCounts>, viewerId: string, today = todayText()): ListRowState {
  const facts = researchFacts(row as ResearchProject & ResearchListCounts);
  const flow = researchFlow(facts);
  const done = flowDone(flow);
  return { flow, done, needsMe: needsMe(researchStepDefs, flow, facts, viewerId), overdue: !done && pastDue(row.end_date, today) };
}
