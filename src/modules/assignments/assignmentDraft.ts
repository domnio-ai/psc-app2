import type { AssignmentInput } from "../../api";

// An assignment being created is kept as a draft in this browser, per person, until it is
// created or discarded: closing the wizard (or the tab) keeps it, and New Assignment continues it.

export type AssignmentDraft = { form: AssignmentInput; savedAt: string };

const key = (userId: string) => `app2.assignmentDraft.${userId}`;

/** Whether the form holds anything the person typed or chose (the defaults alone are no draft). */
export const assignmentFormHasContent = (form: AssignmentInput) =>
  Boolean(
    form.title.trim() || form.description.trim() || form.objective?.trim() || form.scope?.trim() ||
    form.instructions?.trim() || form.division.trim() || form.startDate || form.dueDate ||
    form.leadId || form.memberIds.length,
  );

export function loadAssignmentDraft(userId?: string | null): AssignmentDraft | null {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(key(userId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as AssignmentDraft;
    return draft?.form && typeof draft.form.title === "string" ? draft : null;
  } catch {
    return null;
  }
}

export function saveAssignmentDraft(userId: string | null | undefined, form: AssignmentInput): AssignmentDraft | null {
  if (!userId) return null;
  if (!assignmentFormHasContent(form)) {
    clearAssignmentDraft(userId);
    return null;
  }
  const draft = { form, savedAt: new Date().toISOString() };
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(draft));
  } catch {
    return null;
  }
  return draft;
}

export function clearAssignmentDraft(userId?: string | null) {
  if (!userId) return;
  try {
    window.localStorage.removeItem(key(userId));
  } catch {
    // Storage unavailable: nothing was kept.
  }
}
