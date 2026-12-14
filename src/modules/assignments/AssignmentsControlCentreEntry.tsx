import { useMemo, useState } from "react";
import type { ApiAssignment } from "../../api";
import { listCounters } from "../workflow/steps/listCounters.ts";
import { assignmentsForScope, type SidebarScope } from "../workflow/steps/workScopeRows.ts";
import { assignmentRowState } from "../workflow/steps/listRows.ts";
import { ListCounters, matchesListFilter, type ListFilter } from "../workflow/steps/RecordList";
import AssignmentsPortfolio from "./AssignmentsPortfolio";
import "./assignments-control-centre-entry.css";
import "./assignments-dashboard-standard.css";

import "./assignments-final-prelock-v1.css";
import "./assignment-portfolio-visual-v1.css";
type Props = {
  active: boolean;
  canCreate: boolean;
  currentUserName: string;
  viewerId: string;
  rows: ApiAssignment[];
  /** The sidebar tab: My work lists the assignments the person is on, Manage team all of them. */
  workScope?: SidebarScope;
  notice: string;
  /** The person's unfinished new assignment, kept in this browser. */
  draft?: { title: string; savedAt: string } | null;
  onContinueDraft?: () => void;
  onDiscardDraft?: () => void;
  onCreate: () => void;
  onOpen: (assignment: ApiAssignment) => void | Promise<void>;
  onEdit: (assignment?: ApiAssignment) => void;
  onDelete: (assignment: ApiAssignment) => void | Promise<void>;
  onUpdateStatus: (assignment: ApiAssignment, status: string) => Promise<void>;
};

export default function AssignmentsControlCentreEntry({
  active,
  canCreate,
  currentUserName,
  viewerId,
  rows: allRows,
  workScope = "team",
  notice,
  draft,
  onContinueDraft,
  onDiscardDraft,
  onCreate,
  onOpen,
  onEdit,
  onDelete,
  onUpdateStatus,
}: Props) {
  const [filter, setFilter] = useState<ListFilter>(null);
  const rows = useMemo(() => assignmentsForScope(allRows, workScope, viewerId), [allRows, workScope, viewerId]);
  const states = useMemo(() => new Map(rows.map((row) => [row.id, assignmentRowState(row, viewerId)])), [rows, viewerId]);
  const counts = useMemo(() => listCounters(rows, (row) => states.get(row.id)!), [rows, states]);
  const shownRows = filter ? rows.filter((row) => matchesListFilter(filter, states.get(row.id)!)) : rows;
  if (!active) return null;

  return (
    <section
      className="assignment-management-view assignments-control-centre-entry"
      aria-label="Assignments Control Centre"
    >
      {canCreate && (
        <div className="assignments-control-centre-actions">
          <button type="button" onClick={onCreate}>
            + New Assignment
          </button>
        </div>
      )}
      {canCreate && draft && (
        <div className="assignment-draft-card" role="region" aria-label="Unfinished assignment draft">
          <div>
            <small>DRAFT · NOT YET CREATED</small>
            <strong>{draft.title.trim() || "Untitled assignment"}</strong>
            <span>
              Last saved{" "}
              {new Date(draft.savedAt).toLocaleString("en-KE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
            </span>
          </div>
          <button type="button" className="primary" onClick={onContinueDraft}>Continue draft</button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm("Discard this draft assignment? What you entered will be lost.")) onDiscardDraft?.();
            }}
          >
            Discard
          </button>
        </div>
      )}

      <ListCounters counts={counts} filter={filter} onFilter={setFilter} label="Assignment counters" />

      <AssignmentsPortfolio
        rows={shownRows}
        currentUserName={currentUserName}
        isManager={canCreate}
        notice={notice}
        onOpen={onOpen}
        onEdit={onEdit}
        onDelete={onDelete}
        onUpdateStatus={onUpdateStatus}
      />
    </section>
  );
}
