import { whyDisabled } from "../../../components/whyDisabled";
import type { ApiAssignment, AssignmentInput, ResearchProject } from "../../../api";
import { ResearchAssignmentProgress } from "../ResearchAssignmentProgress";
import { assignmentRef } from "../../assignments/utils/assignmentFormatting";
import { assignmentWizardMissing } from "../../assignments/steps/assignmentWizard";

type AssignmentRequest = ResearchProject["assignment_requests"][number];
type LinkedAssignment = ResearchProject["assignments"][number];

type Props = {
  token: string;
  project: ResearchProject;
  assignmentRows: ApiAssignment[];
  isManager: boolean;
  currentUserId?: string;
  linkId: string;
  draft: AssignmentInput;
  creating: boolean;
  onImportExternal: () => void;
  onLinkIdChange: (value: string) => void;
  onLinkExisting: () => void | Promise<void>;
  onDraftChange: (value: AssignmentInput) => void;
  onCreate: () => void | Promise<void>;
  onApproveRequest: (request: AssignmentRequest) => void | Promise<void>;
  onRejectRequest: (request: AssignmentRequest) => void | Promise<void>;
  onOpenAssignment: (assignment: LinkedAssignment) => void | Promise<void>;
  onUnlinkAssignment: (assignment: LinkedAssignment) => void | Promise<void>;
};

export default function ResearchRelatedAssignmentsPanel({
  token,
  project,
  assignmentRows,
  isManager,
  currentUserId,
  linkId,
  draft,
  creating,
  onImportExternal,
  onLinkIdChange,
  onLinkExisting,
  onDraftChange,
  onCreate,
  onApproveRequest,
  onRejectRequest,
  onOpenAssignment,
  onUnlinkAssignment,
}: Props) {
  // People on this research, for the lead and the members.
  const people = [
    { id: project.lead_id, name: project.lead_name, role: "Lead researcher" },
    ...project.collaborators.map((person) => ({ id: person.id, name: person.name, role: person.role })),
  ].filter((person) => person.id);
  // The same required fields as the assignment creation wizard (the server checks them too).
  const stillNeeded = assignmentWizardMissing({
    title: draft.title,
    description: draft.description,
    objective: draft.objective,
    expectedOutput: draft.expectedOutput,
    leadId: draft.leadId,
    division: draft.division,
    startDate: draft.startDate,
    dueDate: draft.dueDate,
  }).flat();
  const canManage = isManager || project.lead_id === currentUserId;
  const linkedAssignments = project.assignments || [];
  const pendingRequests = (project.assignment_requests || []).filter(
    (request) => request.status === "Pending Approval",
  );

  return (
    <section className="research-work-panel research-related-work-panel">
      <header>
        <div>
          <small>RESEARCH WORK</small>
          <h3>Related assignments</h3>
          <p>Linked assignments are optional. Use them only when research work needs a separate delegated assignment workflow.</p>
        </div>
        <div className="research-work-head-actions">
          <strong>
            {linkedAssignments.length} linked
          </strong>
        </div>
      </header>

      {canManage && (
        <div className="research-assignment-controls">
          {isManager && (
            <div className="research-link-assignment">
              <label>
                Link existing assignment
                <select value={linkId} onChange={(event) => onLinkIdChange(event.target.value)}>
                  <option value="">Select assignment</option>
                  {assignmentRows
                    .filter((assignment) => !linkedAssignments.some((linked) => linked.id === assignment.id))
                    .map((assignment) => (
                      <option key={assignment.id} value={assignment.id}>
                        {assignmentRef(assignment.id)} — {assignment.title}
                      </option>
                    ))}
                </select>
              </label>
              <button type="button" title={!linkId ? "Choose an assignment to link to this research project." : undefined} disabled={!linkId} onClick={onLinkExisting}>
                Link assignment
              </button>
            </div>
          )}

          <details className="research-create-assignment">
            <summary>{isManager ? "+ Create related assignment" : "+ Propose related assignment"}</summary>
            <div className="research-assignment-form">
              <label>
                Assignment title
                <input value={draft.title} onChange={(event) => onDraftChange({ ...draft, title: event.target.value })} />
              </label>
              <label>
                Division
                <input value={draft.division} onChange={(event) => onDraftChange({ ...draft, division: event.target.value })} />
              </label>
              <label className="wide">
                Brief
                <textarea value={draft.description} onChange={(event) => onDraftChange({ ...draft, description: event.target.value })} />
              </label>
              <label className="wide">
                Objective
                <textarea value={draft.objective} onChange={(event) => onDraftChange({ ...draft, objective: event.target.value })} />
              </label>
              <label>
                Expected output
                <input value={draft.expectedOutput} onChange={(event) => onDraftChange({ ...draft, expectedOutput: event.target.value })} />
              </label>
              <label>
                Lead
                <select value={draft.leadId || ""} onChange={(event) => onDraftChange({ ...draft, leadId: event.target.value || null })}>
                  <option value="">Choose the lead</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
              </label>
              <label>
                Start date
                <input type="date" value={draft.startDate || ""} onChange={(event) => onDraftChange({ ...draft, startDate: event.target.value || null })} />
              </label>
              <label>
                Due date
                <input type="date" value={draft.dueDate || ""} onChange={(event) => onDraftChange({ ...draft, dueDate: event.target.value || null })} />
              </label>
              <label>
                Priority
                <select value={draft.priority} onChange={(event) => onDraftChange({ ...draft, priority: event.target.value })}>
                  <option>Low</option>
                  <option>Normal</option>
                  <option>High</option>
                  <option>Critical</option>
                </select>
              </label>
              <fieldset className="wide">
                <legend>Assignment members</legend>
                {people.map((person) => (
                  <label key={person.id}>
                    <input
                      type="checkbox"
                      checked={draft.memberIds.includes(person.id)}
                      onChange={(event) =>
                        onDraftChange({
                          ...draft,
                          memberIds: event.target.checked
                            ? [...draft.memberIds, person.id]
                            : draft.memberIds.filter((id) => id !== person.id),
                        })
                      }
                    />
                    <span>
                      {person.name}
                      <small>{person.role}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {stillNeeded.length > 0 && <p className="research-assignment-needs wide">Still needed: {stillNeeded.join(", ")}.</p>}
              <button title={whyDisabled(creating || stillNeeded.length > 0, [creating, "Please wait: saving."], [stillNeeded.length > 0, `Still needed: ${stillNeeded.join(", ")}.`])}
                className="research-primary-action wide"
                type="button"
                disabled={creating || stillNeeded.length > 0}
                onClick={onCreate}
              >
                {creating ? "Saving..." : isManager ? "Create & link assignment" : "Send to manager for approval"}
              </button>
            </div>
          </details>
        </div>
      )}

      <div className="research-assignment-list">
        {pendingRequests.map((request) => (
          <article key={request.id} className="research-assignment-request">
            <div>
              <span>APPROVAL REQUEST</span>
              <strong>{request.title}</strong>
              <small>{request.division} · proposed by {request.requested_by_name}</small>
            </div>
            <div>
              <b>{request.status}</b>
              <small>{request.due_date ? `Due ${new Date(request.due_date).toLocaleDateString("en-KE")}` : "No due date"}</small>
            </div>
            <p>{request.description || "No description supplied."}</p>
            {isManager && (
              <div className="research-assignment-actions">
                <button type="button" onClick={() => onApproveRequest(request)}>Approve & activate</button>
                <button className="unlink" type="button" onClick={() => onRejectRequest(request)}>Reject with reason</button>
              </div>
            )}
          </article>
        ))}

        {linkedAssignments.map((assignment) => (
          <article key={assignment.id}>
            <div>
              <span>{assignmentRef(assignment.id)}</span>
              <strong>{assignment.title}</strong>
              <small>{assignment.division} · {assignment.relation_type || "Research Work"}</small>
            </div>
            <div>
              <b>{assignment.status}</b>
              <small>{assignment.due_date ? `Due ${new Date(assignment.due_date).toLocaleDateString("en-KE")}` : "No due date"}</small>
            </div>
            <ResearchAssignmentProgress token={token} assignmentId={assignment.id} />
            <div className="research-assignment-actions">
              <button type="button" onClick={() => onOpenAssignment(assignment)}>Open assignment</button>
              {isManager && (
                <button className="unlink" type="button" onClick={() => onUnlinkAssignment(assignment)}>Unlink</button>
              )}
            </div>
          </article>
        ))}

        {!linkedAssignments.length && (
          <div className="research-work-empty">
            <strong>No related assignments yet</strong>
            <p>Create the first assignment for literature review, data collection, analysis, drafting or another research workstream.</p>
          </div>
        )}
      </div>

      <details className="research-related-external-option">
        <summary>Research completed outside REDESY?</summary>
        <div>
          <p>Use the external research import workflow only when a completed report already exists.</p>
          <button type="button" onClick={onImportExternal}>
            Open external import
          </button>
        </div>
      </details>
    </section>
  );
}
