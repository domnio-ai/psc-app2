import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useMemo, useState } from "react";
import { api, type ProposalApproverInfo, type ResearchProposal, type ResearchProposalEvent, type ResearchProposalInput } from "../../api";
import { confirmAction } from "../../components/ConfirmAction";

type View = "decide" | "mine" | "all";
type Props = { token: string; userId: string | null; userRole: string; onOpenProject: (projectId: string) => void; onCount?: (pending: number) => void };

const day = (value: string | null | undefined) => {
  if (!value) return "Not set";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : value;
};
const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const actionLabel: Record<string, string> = { CREATED: "Draft created", SUBMITTED: "Submitted for approval", RESUBMITTED: "Resubmitted after changes", APPROVED: "Approved — research project created", RETURNED: "Returned for changes", REJECTED: "Not approved" };
const emptyInput: ResearchProposalInput = { title: "", conceptNote: "", researchQuestion: "", justification: "", objectives: "", methodology: "", resources: "", expectedStart: null, expectedEnd: null };
const toInput = (row: ResearchProposal): ResearchProposalInput => ({ title: row.title, conceptNote: row.concept_note, researchQuestion: row.research_question, justification: row.justification, objectives: row.objectives, methodology: row.methodology, resources: row.resources, expectedStart: row.start_day, expectedEnd: row.end_day });

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export default function ResearchProposals({ token, userId, userRole, onOpenProject, onCount }: Props) {
  const [rows, setRows] = useState<ResearchProposal[]>([]);
  const [info, setInfo] = useState<ProposalApproverInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ResearchProposal | "new" | null>(null);
  const oversight = ["System Admin", "Director"].includes(userRole);

  const load = async () => {
    try {
      const [list, approver] = await Promise.all([api.researchProposals(token), api.researchProposalApprover(token)]);
      setRows(list);
      setInfo(approver);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Proposals could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  const awaiting = useMemo(() => rows.filter(row => row.can_decide), [rows]);
  const mine = useMemo(() => rows.filter(row => row.proposer_id === userId), [rows, userId]);
  useEffect(() => { onCount?.(awaiting.length); }, [awaiting.length, onCount]);
  const activeView: View = view ?? (awaiting.length ? "decide" : info?.canPropose || mine.length ? "mine" : "all");
  const visible = activeView === "decide" ? awaiting : activeView === "mine" ? mine : rows;
  const selected = rows.find(row => row.id === selectedId) || null;
  const replace = (next: ResearchProposal) => setRows(current => (current.some(row => row.id === next.id) ? current.map(row => (row.id === next.id ? next : row)) : [next, ...current]));

  const views: { id: View; label: string; count: number }[] = [
    ...(awaiting.length || userRole === "Deputy Director" ? [{ id: "decide" as const, label: "Awaiting my decision", count: awaiting.length }] : []),
    ...(info?.canPropose || mine.length ? [{ id: "mine" as const, label: "My proposals", count: mine.length }] : []),
    ...(oversight || userRole === "Deputy Director" ? [{ id: "all" as const, label: oversight ? "All proposals" : "All I can see", count: rows.length }] : []),
  ];

  return (
    <div className="research-proposals" id="research-proposals-panel" role="tabpanel" aria-labelledby="research-record-tab-proposals">
      <div className="rec-head">
        <div>
          <h3>Research proposals</h3>
          <p>{info?.canPropose
            ? `Write a concept note for new research. ${info.approver ? `${info.approver.name}, your Deputy Director,` : "A Deputy Director"} approves it, returns it for changes or declines it. Approved proposals become research projects in Planning, with you as lead.`
            : "Proposals from Researchers and Assistant Directors come to their Deputy Director. Approving one creates the research project in Planning, led by the proposer."}</p>
          {!info?.canPropose && (
            <p className="proposal-who-proposes">
              To start a proposal, a Researcher or Assistant Director signs in and uses <strong>Propose research</strong> on this tab.
              {userRole ? ` Your role (${userRole}) reviews and decides proposals rather than writing them.` : ""}
            </p>
          )}
        </div>
        {info?.canPropose && <button type="button" className="rec-primary" onClick={() => setEditing("new")}>Propose research</button>}
      </div>

      {views.length > 1 && (
        <div className="proposal-views" role="group" aria-label="Proposal view">
          {views.map(item => <button key={item.id} type="button" aria-pressed={activeView === item.id} onClick={() => setView(item.id)}>{item.label}<b>{item.count}</b></button>)}
        </div>
      )}

      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="rec-empty">Loading proposals…</p> : visible.length === 0 ? (
        <div className="rec-empty">
          <strong>{activeView === "decide" ? "No proposals are waiting for your decision." : activeView === "mine" ? "You have not proposed any research yet." : "No proposals yet."}</strong>
          <span>{activeView === "mine" && info?.canPropose ? "Use Propose research to write a concept note for your Deputy Director." : "Submitted proposals appear here."}</span>
        </div>
      ) : (
        <div className="rec-table-wrap">
          <table className="rec-table">
            <thead><tr><th scope="col">Proposal</th><th scope="col">Proposed by</th><th scope="col">Decision by</th><th scope="col">Planned period</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {visible.map(row => (
                <tr key={row.id} data-status={row.can_decide ? "awaiting" : undefined} onClick={() => setSelectedId(row.id)}>
                  <td><button type="button" className="rec-row-open" onClick={event => { event.stopPropagation(); setSelectedId(row.id); }}>{row.title}</button><small>{row.research_question || "No research question yet"}</small></td>
                  <td>{row.proposer_name}</td>
                  <td>{row.approver_name || "Assigned on submission"}</td>
                  <td>{row.start_day ? `${day(row.start_day)} – ${day(row.end_day)}` : "Not set"}</td>
                  <td><span className="rec-status" data-status={row.status.toLowerCase()}>{row.can_decide ? "Awaiting your decision" : row.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && <ProposalDetail token={token} row={selected} info={info} onClose={() => setSelectedId(null)} onSaved={replace} onEdit={() => { setEditing(selected); setSelectedId(null); }} onDeleted={() => { setRows(current => current.filter(row => row.id !== selected.id)); setSelectedId(null); }} onOpenProject={onOpenProject} />}
      {editing && <ProposalEditor token={token} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={saved => { replace(saved); setEditing(null); setView("mine"); setSelectedId(saved.id); }} />}
    </div>
  );
}

function Section({ label, text }: { label: string; text: string }) {
  return <div className="proposal-section"><dt>{label}</dt><dd>{text.trim() || <em>Not written yet</em>}</dd></div>;
}

function ProposalDetail({ token, row, info, onClose, onSaved, onEdit, onDeleted, onOpenProject }: { token: string; row: ResearchProposal; info: ProposalApproverInfo | null; onClose: () => void; onSaved: (row: ResearchProposal) => void; onEdit: () => void; onDeleted: () => void; onOpenProject: (id: string) => void }) {
  const [events, setEvents] = useState<ResearchProposalEvent[]>([]);
  const [note, setNote] = useState("");
  const [approverId, setApproverId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEscape(onClose);
  useEffect(() => { void api.researchProposalEvents(token, row.id).then(setEvents).catch(() => setEvents([])); }, [token, row.id, row.updated_at]);
  const needsChoice = row.can_edit && !info?.approver;
  const run = async (label: string, action: () => Promise<ResearchProposal | void>) => {
    setBusy(label);
    setError("");
    try {
      const next = await action();
      if (next) { onSaved(next); setNote(""); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The action could not be completed.");
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="proposal-title">
        <header>
          <div><small>Proposed by {row.proposer_name}{row.submitted_at ? ` · submitted ${stamp(row.submitted_at)}` : ""}</small><h3 id="proposal-title">{row.title}</h3></div>
          <button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <dl className="rec-facts">
          <div><dt>Status</dt><dd><span className="rec-status" data-status={row.status.toLowerCase()}>{row.status}</span></dd></div>
          <div><dt>Decision by</dt><dd>{row.approver_name || info?.approver?.name || "Chosen on submission"}</dd></div>
          <div><dt>Planned start</dt><dd>{day(row.start_day)}</dd></div>
          <div><dt>Planned finish</dt><dd>{day(row.end_day)}</dd></div>
        </dl>
        {row.decision_note && row.status !== "Submitted" && <p className="rec-latest"><strong>{row.status === "Returned" ? "Changes requested:" : row.status === "Rejected" ? "Reason:" : "Decision note:"}</strong> {row.decision_note}</p>}
        <dl className="proposal-sections">
          <Section label="Concept note" text={row.concept_note} />
          <Section label="Research question" text={row.research_question} />
          <Section label="Justification" text={row.justification} />
          <Section label="Objectives" text={row.objectives} />
          <Section label="Methodology" text={row.methodology} />
          <Section label="Resources needed" text={row.resources} />
        </dl>
        {error && <p className="report-error proposal-error" role="alert">{error}</p>}
        {row.can_decide && (
          <form className="rec-form" onSubmit={event => event.preventDefault()}>
            <label><span>Note to the proposer <em>(required to return or decline)</em></span><textarea rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="What should change, or why it cannot go ahead" /></label>
            <footer>
              <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" className="proposal-decline" disabled={!!busy} onClick={() => void run("reject", () => api.decideResearchProposal(token, row.id, "Reject", note))}>{busy === "reject" ? "Declining…" : "Decline"}</button>
              <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" disabled={!!busy} onClick={() => void run("return", () => api.decideResearchProposal(token, row.id, "Return", note))}>{busy === "return" ? "Returning…" : "Return for changes"}</button>
              <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" className="rec-primary" disabled={!!busy} onClick={() => void run("approve", () => api.decideResearchProposal(token, row.id, "Approve", note))}>{busy === "approve" ? "Approving…" : "Approve and create project"}</button>
            </footer>
          </form>
        )}
        {row.can_edit && (
          <form className="rec-form" onSubmit={event => { event.preventDefault(); void run("submit", () => api.submitResearchProposal(token, row.id, approverId || undefined)); }}>
            {needsChoice && (
              <label>Deputy Director to decide
                <select value={approverId} onChange={event => setApproverId(event.target.value)} required>
                  <option value="">Choose — your reporting line has no Deputy Director</option>
                  {(info?.choices || []).map(item => <option key={item.id} value={item.id}>{item.name}{item.division ? ` — ${item.division}` : ""}</option>)}
                </select>
              </label>
            )}
            <footer>
              {row.status === "Draft" && <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" className="proposal-decline" disabled={!!busy} onClick={async () => { if ((await confirmAction({ title: "Delete this draft proposal?", message: "This cannot be undone.", confirmLabel: "Delete proposal", tone: "danger" }))) void run("delete", async () => { await api.deleteResearchProposal(token, row.id); onDeleted(); }); }}>Delete draft</button>}
              <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" disabled={!!busy} onClick={onEdit}>Edit</button>
              <button title={whyDisabled(!!busy || (needsChoice && !approverId), [!!busy, "Please wait: the last action is still finishing."], [needsChoice && !approverId, "Choose who will approve it first."])} type="submit" className="rec-primary" disabled={!!busy || (needsChoice && !approverId)}>{busy === "submit" ? "Submitting…" : row.status === "Returned" ? "Resubmit for approval" : "Submit for approval"}</button>
            </footer>
          </form>
        )}
        {row.status === "Approved" && row.project_id && (row.can_open_project
          ? <div className="rec-form"><footer><button type="button" className="rec-primary" onClick={() => { onClose(); onOpenProject(row.project_id as string); }}>Open research project</button></footer></div>
          : <p className="rec-readonly">The research project is in Planning, led by {row.proposer_name}. It sits outside your team scope, so it opens for the lead and the research oversight roles.</p>)}
        <section className="rec-history" aria-label="Proposal history">
          <h4>History</h4>
          {events.length === 0 ? <p>No history yet.</p> : (
            <ol>{events.map(item => <li key={item.id}><span>{stamp(item.created_at)} · {item.user_name}</span><strong>{actionLabel[item.action] || item.action}</strong>{item.note && <p>{item.note}</p>}</li>)}</ol>
          )}
        </section>
      </section>
    </div>
  );
}

function ProposalEditor({ token, row, onClose, onSaved }: { token: string; row: ResearchProposal | null; onClose: () => void; onSaved: (row: ResearchProposal) => void }) {
  const [form, setForm] = useState<ResearchProposalInput>(row ? toInput(row) : emptyInput);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscape(onClose);
  const set = (key: keyof ResearchProposalInput) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [key]: key === "expectedStart" || key === "expectedEnd" ? event.target.value || null : event.target.value }));
  const save = async () => {
    setSaving(true);
    try {
      onSaved(row ? await api.updateResearchProposal(token, row.id, form) : await api.createResearchProposal(token, form));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The proposal could not be saved.");
      setSaving(false);
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="proposal-editor-title">
        <header><div><small>{row ? `Editing · ${row.status}` : "New proposal"}</small><h3 id="proposal-editor-title">{row ? row.title : "Propose research"}</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <form className="rec-form" onSubmit={event => { event.preventDefault(); void save(); }}>
          <p className="proposal-hint">Save as often as you like. Every section and both dates are needed before you can submit.</p>
          <label>Title<input value={form.title} maxLength={240} onChange={set("title")} required minLength={4} /></label>
          <label>Concept note<textarea rows={4} value={form.conceptNote} onChange={set("conceptNote")} placeholder="The problem, the context and what the study will produce" /></label>
          <label>Research question<textarea rows={2} value={form.researchQuestion} onChange={set("researchQuestion")} /></label>
          <label>Justification<textarea rows={3} value={form.justification} onChange={set("justification")} placeholder="Why the Commission needs this now; the mandate or policy it serves" /></label>
          <label>Objectives<textarea rows={3} value={form.objectives} onChange={set("objectives")} /></label>
          <label>Methodology<textarea rows={3} value={form.methodology} onChange={set("methodology")} /></label>
          <label>Resources needed<textarea rows={2} value={form.resources} onChange={set("resources")} placeholder="Team, data access, fieldwork, budget estimate" /></label>
          <div className="rec-form-row proposal-dates">
            <label>Expected start<input type="date" value={form.expectedStart || ""} onChange={set("expectedStart")} /></label>
            <label>Expected finish<input type="date" value={form.expectedEnd || ""} min={form.expectedStart || undefined} onChange={set("expectedEnd")} /></label>
          </div>
          {error && <p className="report-error" role="alert">{error}</p>}
          <footer><button type="button" onClick={onClose}>Cancel</button><button title={whyDisabled(saving || form.title.trim().length < 4, [saving, "Please wait: saving."], [form.title.trim().length < 4, "Enter a title of at least 4 characters."])} type="submit" className="rec-primary" disabled={saving || form.title.trim().length < 4}>{saving ? "Saving…" : "Save proposal"}</button></footer>
        </form>
      </section>
    </div>
  );
}
