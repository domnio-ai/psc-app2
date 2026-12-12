/** What each step of the task creation wizard still needs: What, Who, When, Check. */
/** A task needs a brief: what it is for and what to do, so its owner can start without asking. */
export const TASK_BRIEF_MIN = 10;

export function taskWizardMissing(draft: { assignmentId: string; title: string; ownerId: string; startDate: string; dueDate: string; purpose?: string; description?: string }): string[][] {
  const what: string[] = [];
  if (!draft.assignmentId) what.push("the assignment");
  if (!draft.title.trim()) what.push("a title");
  if ((draft.purpose ?? "").trim().length < TASK_BRIEF_MIN) what.push(`the purpose (${TASK_BRIEF_MIN} characters or more)`);
  if ((draft.description ?? "").trim().length < TASK_BRIEF_MIN) what.push(`a description of the work (${TASK_BRIEF_MIN} characters or more)`);
  const who = draft.ownerId ? [] : ["the owner"];
  const when: string[] = [];
  if (!draft.startDate) when.push("the start date");
  if (!draft.dueDate) when.push("the due date");
  else if (draft.startDate && draft.dueDate < draft.startDate) when.push("a due date on or after the start date");
  return [what, who, when, []];
}
