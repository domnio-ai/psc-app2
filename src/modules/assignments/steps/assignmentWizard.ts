/** What each step of the assignment creation wizard still needs: Brief, Team, Dates & priority,
 *  Check your answers. Mirrors the required fields of the assignment editor. */
export type AssignmentWizardForm = {
  title: string;
  description: string;
  objective: string;
  expectedOutput: string;
  leadId?: string | null;
  division: string;
  startDate: string | null;
  dueDate: string | null;
};

const blank = (value: string | null | undefined) => !String(value || "").trim();

export function assignmentWizardMissing(form: AssignmentWizardForm): string[][] {
  const brief: string[] = [];
  if (String(form.title || "").trim().length < 4) brief.push("a title of at least 4 characters");
  if (blank(form.description)) brief.push("the brief");
  if (blank(form.objective)) brief.push("the objective");
  if (blank(form.expectedOutput)) brief.push("the expected output");
  const team = form.leadId ? [] : ["the lead"];
  const dates: string[] = [];
  if (blank(form.division)) dates.push("the division");
  if (!form.startDate) dates.push("the start date");
  if (!form.dueDate) dates.push("the due date");
  else if (form.startDate && form.dueDate < form.startDate) dates.push("a due date on or after the start date");
  return [brief, team, dates, []];
}
