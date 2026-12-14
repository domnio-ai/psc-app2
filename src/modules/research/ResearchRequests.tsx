import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useMemo, useState } from "react";
import { api, type ResearchRequest, type ResearchRequestInput } from "../../api";
import PublicSubmissionsPanel from "./PublicSubmissionsPanel";

// Feature 6: research requests from ministries and other bodies, logged by PSC staff on the
// requester's behalf and triaged by a Deputy Director, Director or System Admin.

type View = "triage" | "accepted" | "declined" | "all";
type Props = { onCount?: (waiting: number) => void; onOpenProposals?: () => void };

const day = (value: string | null | undefined) => {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : value;
};
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const emptyInput = (): ResearchRequestInput => ({ requestingInstitution: "", requesterName: "", requesterContact: "", receivedVia: "Letter", receivedOn: today(), topic: "", researchQuestion: "", background: "", urgency: "Routine", neededBy: null });

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export default function ResearchRequests({ onCount, onOpenProposals }: Props) {
  const [rows, setRows] = useState<ResearchRequest[]>([]);
  const [canTriage, setCanTriage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);

  const load = async () => {
    try {
      const result = await api.researchRequests();
      setRows(result.requests);
      setCanTriage(result.canTriage);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Research requests could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const waiting = useMemo(() => rows.filter((row) => row.status === "Logged"), [rows]);
  useEffect(() => { onCount?.(canTriage ? waiting.length : 0); }, [waiting.length, canTriage, onCount]);

  const activeView: View = view ?? (waiting.length ? "triage" : "all");
  const q = search.trim().toLowerCase();
  const visible = rows.filter((row) =>
    (activeView === "all" || (activeView === "triage" ? row.status === "Logged" : activeView === "accepted" ? row.status === "Accepted" : row.status === "Declined")) &&
    (!q || [row.reference, row.requesting_institution, row.topic, row.requester_name].some((text) => String(text || "").toLowerCase().includes(q))));
  const selected = rows.find((row) => row.id === selectedId) || null;
  const replace = (next: ResearchRequest) => setRows((current) => (current.some((row) => row.id === next.id) ? current.map((row) => (row.id === next.id ? next : row)) : [next, ...current]));
  const views: { id: View; label: string; count: number }[] = [
    { id: "triage", label: canTriage ? "To triage" : "Waiting", count: waiting.length },
    { id: "accepted", label: "Accepted", count: rows.filter((row) => row.status === "Accepted").length },
    { id: "declined", label: "Declined", count: rows.filter((row) => row.status === "Declined").length },
    { id: "all", label: "All", count: rows.length },
  ];

  return (
    <div className="research-proposals research-requests" id="research-requests-panel" role="tabpanel" aria-labelledby="research-record-tab-requests">
      <div className="rec-head">
        <div>
          <h3>Research requests</h3>
          <p>Log requests that ministries and other bodies send by letter, email, phone or in meetings. {canTriage ? "Accepting a request gives it to an officer as a draft research proposal." : "A Deputy Director or Director accepts or declines each request."}</p>
        </div>
        <button type="button" className="rec-primary" onClick={() => setLogging(true)}>Log a request</button>
      </div>
      {canTriage && <PublicSubmissionsPanel onLogged={() => void load()} />}

      <div className="rec-toolbar">
        <div className="proposal-views" role="group" aria-label="Request view">
          {views.map((item) => <button key={item.id} type="button" aria-pressed={activeView === item.id} onClick={() => setView(item.id)}>{item.label}<b>{item.count}</b></button>)}
        </div>
        <label className="rec-search"><span className="sr-only">Search requests</span><input type="search" placeholder="Search reference, institution or topic" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      </div>

      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="rec-empty">Loading requests…</p> : visible.length === 0 ? (
        <div className="rec-empty">
          <strong>{rows.length ? "No requests in this view." : "No research requests have been logged yet."}</strong>
          <span>{rows.length ? "Choose another view or clear the search." : "Use “Log a request” when a ministry or another body asks the Commission for research."}</span>
        </div>
      ) : (
        <div className="rec-table-wrap">
          <table className="rec-table">
            <thead><tr><th scope="col">Request</th><th scope="col">From</th><th scope="col">Received</th><th scope="col">Needed by</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} data-status={row.status === "Logged" && row.urgency !== "Routine" ? "awaiting" : undefined} onClick={() => setSelectedId(row.id)}>
                  <td><button type="button" className="rec-row-open" onClick={(event) => { event.stopPropagation(); setSelectedId(row.id); }}>{row.topic}</button><small>{row.reference}{row.urgency !== "Routine" ? ` · ${row.urgency}` : ""}</small></td>
                  <td>{row.requesting_institution}</td>
                  <td>{day(row.received_day)}<small className="rec-sub">{row.received_via}</small></td>
                  <td>{day(row.needed_day)}</td>
                  <td><span className="rec-status" data-status={row.status === "Accepted" ? "approved" : row.status === "Declined" ? "rejected" : "submitted"}>{row.status === "Logged" ? "Waiting for triage" : row.status === "Accepted" ? `Accepted · ${row.assigned_to_name || ""}` : "Declined"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && <RequestDetail row={selected} canTriage={canTriage} onClose={() => setSelectedId(null)} onSaved={replace} onOpenProposals={onOpenProposals} />}
      {logging && <RequestEditor onClose={() => setLogging(false)} onSaved={(row) => { replace(row); setLogging(false); setView("triage"); setSelectedId(row.id); }} />}
    </div>
  );
}

function RequestDetail({ row, canTriage, onClose, onSaved, onOpenProposals }: { row: ResearchRequest; canTriage: boolean; onClose: () => void; onSaved: (row: ResearchRequest) => void; onOpenProposals?: () => void }) {
  const [assignees, setAssignees] = useState<{ id: string; name: string; role: string; division: string }[]>([]);
  const [assigneeId, setAssigneeId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEscape(onClose);
  const deciding = canTriage && row.status === "Logged";
  useEffect(() => { if (deciding) void api.researchRequestAssignees().then(setAssignees).catch(() => setAssignees([])); }, [deciding]);
  const decide = async (decision: "Accept" | "Decline") => {
    setBusy(decision);
    setError("");
    try {
      onSaved(await api.decideResearchRequest(row.id, decision, note, decision === "Accept" ? assigneeId : null));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The decision could not be saved.");
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="request-title">
        <header>
          <div><small>{row.reference} · logged by {row.logged_by_name}</small><h3 id="request-title">{row.topic}</h3></div>
          <button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <dl className="rec-facts">
          <div><dt>From</dt><dd>{row.requesting_institution}</dd></div>
          <div><dt>Contact</dt><dd>{[row.requester_name, row.requester_contact].filter(Boolean).join(" · ") || "—"}</dd></div>
          <div><dt>Received</dt><dd>{day(row.received_day)} by {row.received_via.toLowerCase()}</dd></div>
          <div><dt>Needed by</dt><dd>{day(row.needed_day)}{row.urgency !== "Routine" ? ` · ${row.urgency}` : ""}</dd></div>
        </dl>
        <dl className="proposal-sections">
          <div className="proposal-section"><dt>What they want to know</dt><dd>{row.research_question || <em>Not recorded</em>}</dd></div>
          <div className="proposal-section"><dt>Background</dt><dd>{row.background || <em>Not recorded</em>}</dd></div>
        </dl>
        {row.status !== "Logged" && (
          <p className="rec-latest"><strong>{row.status} by {row.decided_by_name}:</strong> {row.status === "Accepted" ? `${row.assigned_to_name} is preparing the research proposal${row.proposal_status ? ` (proposal ${row.proposal_status.toLowerCase()})` : ""}.` : ""} {row.triage_note}</p>
        )}
        {row.status === "Accepted" && onOpenProposals && (
          <div className="rec-form"><footer><button type="button" className="rec-primary" onClick={() => { onClose(); onOpenProposals(); }}>Go to proposals</button></footer></div>
        )}
        {error && <p className="report-error proposal-error" role="alert">{error}</p>}
        {deciding && (
          <form className="rec-form" onSubmit={(event) => event.preventDefault()}>
            <label>Officer to prepare the proposal
              <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
                <option value="">Choose an officer</option>
                {assignees.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.role}{item.division ? `, ${item.division}` : ""}</option>)}
              </select>
            </label>
            <label><span>Note <em>(required to decline)</em></span><textarea rows={2} value={note} placeholder="Guidance for the officer, or why the request cannot be taken on" onChange={(event) => setNote(event.target.value)} /></label>
            <footer>
              <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" className="proposal-decline" disabled={!!busy} onClick={() => void decide("Decline")}>{busy === "Decline" ? "Declining…" : "Decline"}</button>
              <button title={whyDisabled(!!busy || !assigneeId, [!!busy, "Please wait: the last action is still finishing."], [!assigneeId, "Choose who will lead it first."])} type="button" className="rec-primary" disabled={!!busy || !assigneeId} onClick={() => void decide("Accept")}>{busy === "Accept" ? "Accepting…" : "Accept and create proposal"}</button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}

function RequestEditor({ onClose, onSaved }: { onClose: () => void; onSaved: (row: ResearchRequest) => void }) {
  const [form, setForm] = useState<ResearchRequestInput>(emptyInput);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscape(onClose);
  const set = (key: keyof ResearchRequestInput) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: key === "neededBy" ? event.target.value || null : event.target.value }));
  const ready = form.requestingInstitution.trim().length >= 2 && form.topic.trim().length >= 4 && form.receivedOn;
  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      onSaved(await api.logResearchRequest(form));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be logged.");
      setSaving(false);
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="request-editor-title">
        <header><div><small>Research request</small><h3 id="request-editor-title">Log a request</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <form className="rec-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label>Requesting ministry, department or body<input value={form.requestingInstitution} maxLength={200} onChange={set("requestingInstitution")} required /></label>
          <div className="rec-form-row request-contact-row">
            <label>Contact person<input value={form.requesterName} maxLength={160} onChange={set("requesterName")} /></label>
            <label>Email or phone<input value={form.requesterContact} maxLength={200} onChange={set("requesterContact")} /></label>
          </div>
          <div className="rec-form-row request-received-row">
            <label>Received by
              <select value={form.receivedVia} onChange={set("receivedVia")}>{["Letter", "Email", "Phone", "Meeting", "Other"].map((item) => <option key={item}>{item}</option>)}</select>
            </label>
            <label>Date received<input type="date" value={form.receivedOn} max={today()} onChange={set("receivedOn")} required /></label>
          </div>
          <label>Topic<input value={form.topic} maxLength={240} placeholder="A short title for the research asked for" onChange={set("topic")} required /></label>
          <label>What they want to know<textarea rows={2} value={form.researchQuestion} onChange={set("researchQuestion")} /></label>
          <label>Background<textarea rows={3} value={form.background} placeholder="Why they are asking, and anything they attached or referred to" onChange={set("background")} /></label>
          <div className="rec-form-row">
            <label>Urgency
              <select value={form.urgency} onChange={set("urgency")}>{["Routine", "Priority", "Urgent"].map((item) => <option key={item}>{item}</option>)}</select>
            </label>
            <label>Needed by<input type="date" value={form.neededBy || ""} min={form.receivedOn} onChange={set("neededBy")} /></label>
          </div>
          {error && <p className="report-error" role="alert">{error}</p>}
          <footer><button type="button" onClick={onClose}>Cancel</button><button title={whyDisabled(!ready || saving, [saving, "Please wait: saving."], [!ready, "Fill in the required fields first."])} type="submit" className="rec-primary" disabled={!ready || saving}>{saving ? "Logging…" : "Log request"}</button></footer>
        </form>
      </section>
    </div>
  );
}
