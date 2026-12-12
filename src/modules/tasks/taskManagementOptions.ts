export type TaskManagementPerson = {
  id: string;
  name: string;
  role: string;
  active?: boolean;
  supervisor_id?: string | null;
};

export type TaskReviewerOption = {
  id: string;
  name: string;
};

export type TaskAssigneeOption = {
  id: string;
  name: string;
  role: string;
};

export const deriveTaskReviewerOptions = (
  users: TaskManagementPerson[],
  assignmentMembers: TaskManagementPerson[],
  ownerId: string,
): TaskReviewerOption[] => {
  const owner = assignmentMembers.find((candidate) => candidate.id === ownerId);

  return users
    .filter((member) => {
      const assignmentMember = assignmentMembers.some(
        (candidate) => candidate.id === member.id,
      );

      return Boolean(
        member.active &&
          member.role !== "System Admin" &&
          member.id !== ownerId &&
          (assignmentMember ||
            (owner?.supervisor_id &&
              (member.id === owner.supervisor_id ||
                member.supervisor_id === owner.supervisor_id))),
      );
    })
    .map((member) => ({
      id: member.id,
      name: member.name,
    }));
};

export const deriveTaskAssigneeOptions = (
  assignmentMembers: TaskManagementPerson[],
): TaskAssigneeOption[] =>
  assignmentMembers.map((member) => ({
    id: member.id,
    name: member.name,
    role: member.role,
  }));

/** Keeps the task's current person in a menu even when the list behind it is not loaded (a task
 *  opened from the Tasks page), so the menu shows them and saving cannot clear them. */
export const withCurrentPerson = <T extends { id: string; name: string }>(
  options: T[],
  id: string | null | undefined,
  name: string | null | undefined,
  extra: Omit<T, "id" | "name">,
): T[] =>
  !id || options.some((option) => option.id === id)
    ? options
    : [{ ...(extra as object), id, name: name || "Current person" } as T, ...options];
