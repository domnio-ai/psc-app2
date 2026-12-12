import type { ApiAssignment, ApiAssignmentTask } from "../../../api";

/** "mine" is the sidebar's My work tab, "team" its Manage team (Oversight) tab. */
export type SidebarScope = "mine" | "team";

/** My work shows the assignments the person is on, the same rule as the sidebar count. */
export function assignmentsForScope<T extends Pick<ApiAssignment, "members">>(rows: T[], scope: SidebarScope, viewerId: string): T[] {
  if (scope === "team") return rows;
  return rows.filter((row) => (row.members || []).some((member) => member.id === viewerId));
}

export type TaskView = "My Tasks" | "For Review" | "Task Requests" | "Requests for Approval" | "Team Scope" | "All Permitted";

/** The tasks a task tab lists; its counters count these and no others. */
export function tasksForView<T extends Pick<ApiAssignmentTask, "owner_id" | "reviewer_id">>(rows: T[], view: TaskView, viewerId: string): T[] {
  return rows.filter((task) =>
    view === "My Tasks" ? task.owner_id === viewerId
      : view === "For Review" ? task.reviewer_id === viewerId
        : view === "Team Scope" ? task.owner_id !== viewerId
          : view === "All Permitted");
}
