/** What each step of the task creation wizard still needs: What, Who, When, Check. */
export function taskWizardMissing(draft: { assignmentId: string; title: string; ownerId: string; startDate: string; dueDate: string }): string[][] {
  const what: string[] = [];
  if (!draft.assignmentId) what.push("the assignment");
  if (!draft.title.trim()) what.push("a title");
  const who = draft.ownerId ? [] : ["the owner"];
  const when: string[] = [];
  if (!draft.startDate) when.push("the start date");
  if (!draft.dueDate) when.push("the due date");
  else if (draft.startDate && draft.dueDate < draft.startDate) when.push("a due date on or after the start date");
  return [what, who, when, []];
}
