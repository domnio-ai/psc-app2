import { useEffect, useState } from "react";
import { api, type ApiUser, type ResearchProject } from "../../../api";
import { showActionToast } from "../../../components/actionToast";
import { whyDisabled } from "../../../components/whyDisabled";
import "./research-oversight-panel.css";

// The Plan step's "Review & oversight" card: the formal reviewer(s) who approve the report and the
// manager who oversees the project. Both are chosen at creation and can be changed here.

type Person = { id: string; name: string; role: string; enabled?: boolean };

type Props = {
  token: string;
  project: ResearchProject;
  canEdit: boolean;
  /** Eligible reviewers from the server: the lead's supervisor and that supervisor's team. */
  eligibleReviewers: ApiUser[];
  eligibleReviewersLoading: boolean;
  /** Everyone the viewer can see, for the oversight choice. */
  people: Person[];
  onSaved: () => Promise<void>;
};

const OVERSIGHT_ROLES = ["Assistant Director", "Deputy Director", "Director"];

export default function ResearchOversightPanel({ token, project, canEdit, eligibleReviewers, eligibleReviewersLoading, people, onSaved }: Props) {
  const assigned = (project.reviewers || []).map((reviewer) => reviewer.reviewer_id);
  const [reviewerIds, setReviewerIds] = useState<string[]>(assigned);
  const [oversightId, setOversightId] = useState(project.oversight_manager_id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // A different project, or a saved change, resets the choices to what is recorded.
  const assignedKey = assigned.join(",");
  useEffect(() => {
    setReviewerIds(assignedKey ? assignedKey.split(",") : []);
    setOversightId(project.oversight_manager_id || "");
    setError("");
  }, [project.id, assignedKey, project.oversight_manager_id]);

  const reviewerOptions = new Map<string, { id: string; name: string; role: string }>();
  for (const reviewer of project.reviewers || []) reviewerOptions.set(reviewer.reviewer_id, { id: reviewer.reviewer_id, name: reviewer.name, role: reviewer.role || "Reviewer" });
  for (const user of eligibleReviewers) reviewerOptions.set(user.id, { id: user.id, name: user.name, role: user.role });
  const oversightOptions = new Map<string, { id: string; name: string; role: string }>();
  if (project.oversight_manager_id) oversightOptions.set(project.oversight_manager_id, { id: project.oversight_manager_id, name: project.oversight_manager_name || "Current oversight manager", role: project.oversight_manager_role || "" });
  for (const person of people) {
    if (person.enabled !== false && person.id !== project.lead_id && OVERSIGHT_ROLES.includes(person.role)) oversightOptions.set(person.id, person);
  }

  const reviewersChanged = [...reviewerIds].sort().join(",") !== [...assigned].sort().join(",");
  const oversightChanged = (oversightId || "") !== (project.oversight_manager_id || "");

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      if (reviewersChanged) await api.updateResearchReviewers(token, project.id, reviewerIds);
      if (oversightChanged) await api.updateResearchOversight(token, project.id, oversightId || null);
      await onSaved();
      const names = reviewerIds.map((id) => reviewerOptions.get(id)?.name).filter(Boolean).join(", ");
      showActionToast(
        `Saved. Reviewer: ${names || "none"}. Oversight: ${oversightOptions.get(oversightId)?.name || "the lead's supervisor"}. They have been notified.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The reviewer and oversight could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="research-oversight-panel" data-fix-target="reviewers" aria-labelledby="research-oversight-title">
      <header>
        <small>PLAN</small>
        <h3 id="research-oversight-title">Review &amp; oversight</h3>
        <p>The reviewer approves the research report; the oversight manager follows the project. You can change both until the report is submitted.</p>
      </header>
      {error && <p className="research-oversight-error" role="alert">{error}</p>}
      <fieldset disabled={!canEdit || busy}>
        <legend>Formal reviewer{reviewerIds.length === 1 ? "" : "s"} <small>{reviewerIds.length} selected</small></legend>
        {eligibleReviewersLoading && <p className="research-oversight-help">Loading eligible reviewers…</p>}
        {!eligibleReviewersLoading && reviewerOptions.size === 0 && (
          <p className="research-oversight-help">
            {canEdit
              ? `No eligible reviewer is available. Reviewers come from ${project.lead_name || "the lead"}'s supervisor and that supervisor's team: ask the System Administrator to record the lead's supervisor under Team & Users.`
              : "No reviewer has been chosen yet."}
          </p>
        )}
        <div className="research-oversight-options">
          {[...reviewerOptions.values()].map((option) => (
            <label key={option.id}>
              <input
                type="checkbox"
                checked={reviewerIds.includes(option.id)}
                onChange={(event) => setReviewerIds((current) => event.target.checked ? [...current, option.id] : current.filter((id) => id !== option.id))}
              />
              <span><strong>{option.name}</strong><small>{option.role}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="research-oversight-select" data-fix-target="oversight">
        Oversight manager
        <select value={oversightId} disabled={!canEdit || busy} onChange={(event) => setOversightId(event.target.value)}>
          <option value="">{oversightOptions.size ? "Choose an oversight manager" : "No manager available"}</option>
          {[...oversightOptions.values()].map((option) => (
            <option key={option.id} value={option.id}>{option.name}{option.role ? ` — ${option.role}` : ""}</option>
          ))}
        </select>
      </label>
      {canEdit ? (
        <footer>
          <button
            type="button"
            className="primary"
            title={whyDisabled(busy || (!reviewersChanged && !oversightChanged), [busy, "Please wait: saving."], [!reviewersChanged && !oversightChanged, "Change the reviewer or oversight manager first."])}
            disabled={busy || (!reviewersChanged && !oversightChanged)}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save reviewer & oversight"}
          </button>
        </footer>
      ) : (
        <p className="research-oversight-help">Only the Research Lead or an authorised manager can change these.</p>
      )}
    </section>
  );
}
