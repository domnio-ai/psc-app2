import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useMemo, useState } from "react";
import { api, type RecommendationOwner, type RecommendationSource, type RecommendationStatus, type RecommendationUpdate, type ReportRecommendation } from "../../api";

const STATUSES: RecommendationStatus[] = ["Not started", "In progress", "Implemented", "Not accepted"];
type Filter = "Open" | "Overdue" | "Implemented" | "Not accepted" | "All";

const day = (value: string | null | undefined) => {
  if (!value) return "No due date";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
};
const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const statusKey = (row: Pick<ReportRecommendation, "status" | "overdue">) => (row.overdue ? "overdue" : row.status.toLowerCase().replace(/\s+/g, "-"));
const isOpen = (row: ReportRecommendation) => row.status === "Not started" || row.status === "In progress";

type Props = { token: string; isManager: boolean };

export default function RecommendationTracker({ token, isManager }: Props) {
  const [rows, setRows] = useState<ReportRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("Open");
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setRows(await api.recommendations(token));
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Recommendations could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    void api.me(token).then(user => setMyId(user.id)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const counts = useMemo(() => ({
    open: rows.filter(isOpen).length,
    overdue: rows.filter(row => row.overdue).length,
    implemented: rows.filter(row => row.status === "Implemented").length,
    declined: rows.filter(row => row.status === "Not accepted").length,
  }), [rows]);
  const rate = counts.implemented + counts.declined + counts.open ? Math.round((counts.implemented / (counts.implemented + counts.declined + counts.open)) * 100) : 0;

  const visible = rows.filter(row => {
    if (filter === "Open" && !isOpen(row)) return false;
    if (filter === "Overdue" && !row.overdue) return false;
    if (filter === "Implemented" && row.status !== "Implemented") return false;
    if (filter === "Not accepted" && row.status !== "Not accepted") return false;
    if (mineOnly && row.owner_id !== myId) return false;
    const q = search.trim().toLowerCase();
    return !q || [row.recommendation, row.source_title, row.target_institution, row.owner_name].some(text => text.toLowerCase().includes(q));
  });
  const selected = rows.find(row => row.id === selectedId) || null;
  const replace = (next: ReportRecommendation) => setRows(current => current.map(row => (row.id === next.id ? next : row)));

  return (
    <div className="recommendation-tracker">
      <div className="rec-head">
        <div>
          <h3>Recommendation follow-up</h3>
          <p>Each recommendation from a completed report has a PSC officer who follows it up with the receiving institution and records the progress reported.</p>
        </div>
        {isManager && <button type="button" className="rec-primary" onClick={() => setAdding(true)}>Add recommendation</button>}
      </div>

      <div className="rec-figures" aria-label="Recommendation summary">
        <button type="button" data-tone="open" aria-pressed={filter === "Open"} onClick={() => setFilter("Open")}><strong>{counts.open}</strong><span>Open</span></button>
        <button type="button" data-tone="overdue" aria-pressed={filter === "Overdue"} onClick={() => setFilter("Overdue")}><strong>{counts.overdue}</strong><span>Overdue</span></button>
        <button type="button" data-tone="implemented" aria-pressed={filter === "Implemented"} onClick={() => setFilter("Implemented")}><strong>{counts.implemented}</strong><span>Implemented</span></button>
        <button type="button" data-tone="declined" aria-pressed={filter === "Not accepted"} onClick={() => setFilter("Not accepted")}><strong>{counts.declined}</strong><span>Not accepted</span></button>
        <div className="rec-rate" data-tone="rate"><strong>{rows.length ? `${rate}%` : "—"}</strong><span>Implementation rate</span></div>
      </div>

      <div className="rec-toolbar">
        <label className="rec-search"><span className="sr-only">Search recommendations</span><input type="search" placeholder="Search recommendation, report, institution or owner" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label className="rec-check"><input type="checkbox" checked={mineOnly} onChange={event => setMineOnly(event.target.checked)} /> Only mine</label>
        <button type="button" className="rec-link" aria-pressed={filter === "All"} onClick={() => setFilter("All")}>Show all ({rows.length})</button>
      </div>

      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="rec-empty">Loading recommendations…</p> : visible.length === 0 ? (
        <div className="rec-empty">
          <strong>{rows.length ? "No recommendations match this view." : "No recommendations are being tracked yet."}</strong>
          <span>{rows.length ? "Change the filter or search to see others." : isManager ? "Add the recommendations from a completed report to start following them up." : "Recommendations appear here once a manager adds them from a completed report."}</span>
        </div>
      ) : (
        <div className="rec-table-wrap">
          <table className="rec-table">
            <thead><tr><th scope="col">Recommendation</th><th scope="col">Institution</th><th scope="col">Owner</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {visible.map(row => (
                <tr key={row.id} data-status={statusKey(row)} onClick={() => setSelectedId(row.id)}>
                  <td>
                    <button type="button" className="rec-row-open" onClick={event => { event.stopPropagation(); setSelectedId(row.id); }}>{row.recommendation}</button>
                    <small>{row.source_title}</small>
                  </td>
                  <td>{row.target_institution}</td>
                  <td>{row.owner_name}</td>
                  <td className={row.overdue ? "rec-due-late" : undefined}>{day(row.due_day)}</td>
                  <td><span className="rec-status" data-status={statusKey(row)}>{row.overdue ? `Overdue · ${row.status}` : row.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && <RecommendationDetail token={token} row={selected} onClose={() => setSelectedId(null)} onSaved={replace} />}
      {adding && <AddRecommendation token={token} onClose={() => setAdding(false)} onCreated={() => { setAdding(false); setFilter("Open"); void load(); }} />}
    </div>
  );
}

function RecommendationDetail({ token, row, onClose, onSaved }: { token: string; row: ReportRecommendation; onClose: () => void; onSaved: (row: ReportRecommendation) => void }) {
  const [status, setStatus] = useState<RecommendationStatus>(row.status);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState(row.evidence);
  const [history, setHistory] = useState<RecommendationUpdate[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void api.recommendationUpdates(token, row.id).then(setHistory).catch(() => setHistory([])); }, [token, row.id, row.updated_at]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const changed = status !== row.status || note.trim() !== "" || evidence.trim() !== row.evidence.trim();
  const save = async () => {
    if (status === "Implemented" && !evidence.trim()) { setError("Record the evidence of implementation before marking it implemented."); return; }
    setSaving(true);
    try {
      const body: { status?: RecommendationStatus; progressNote?: string; evidence?: string } = {};
      if (status !== row.status) body.status = status;
      if (note.trim()) body.progressNote = note.trim();
      if (evidence.trim() !== row.evidence.trim()) body.evidence = evidence.trim();
      onSaved(await api.updateRecommendation(token, row.id, body));
      setNote("");
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The update could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog" role="dialog" aria-modal="true" aria-labelledby="rec-detail-title">
        <header>
          <div>
            <small>{row.source_title}</small>
            <h3 id="rec-detail-title">{row.recommendation}</h3>
          </div>
          <button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <dl className="rec-facts">
          <div><dt>Institution</dt><dd>{row.target_institution}</dd></div>
          <div><dt>Owner</dt><dd>{row.owner_name}</dd></div>
          <div><dt>Due</dt><dd className={row.overdue ? "rec-due-late" : undefined}>{day(row.due_day)}{row.overdue ? " (overdue)" : ""}</dd></div>
          <div><dt>Status</dt><dd><span className="rec-status" data-status={statusKey(row)}>{row.status}</span></dd></div>
        </dl>
        {row.progress_note && <p className="rec-latest"><strong>Latest progress:</strong> {row.progress_note}</p>}
        {row.can_update ? (
          <form className="rec-form" onSubmit={event => { event.preventDefault(); void save(); }}>
            <label>Status
              <select value={status} onChange={event => setStatus(event.target.value as RecommendationStatus)}>
                {STATUSES.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Progress reported by the institution
              <textarea rows={3} value={note} placeholder="What did the institution report since the last update?" onChange={event => setNote(event.target.value)} />
            </label>
            <label><span>Evidence of implementation {status === "Implemented" && <em>(required)</em>}</span>
              <textarea rows={2} value={evidence} placeholder="Circular, letter reference, gazette notice or other proof" onChange={event => setEvidence(event.target.value)} />
            </label>
            {error && <p className="report-error" role="alert">{error}</p>}
            <footer><button type="button" onClick={onClose}>Close</button><button title={whyDisabled(!changed || saving, [saving, "Please wait: saving."], [!changed, "Nothing has changed yet."])} type="submit" className="rec-primary" disabled={!changed || saving}>{saving ? "Saving…" : "Save update"}</button></footer>
          </form>
        ) : <p className="rec-readonly">Only {row.owner_name}, the person who added it, or a manager can record progress on this recommendation.</p>}
        <section className="rec-history" aria-label="Update history">
          <h4>History</h4>
          {history.length === 0 ? <p>No updates yet.</p> : (
            <ol>{history.map(item => (
              <li key={item.id}>
                <span>{stamp(item.created_at)} · {item.user_name}</span>
                <strong>{item.from_status && item.from_status !== item.to_status ? `${item.from_status} → ${item.to_status}` : item.to_status}</strong>
                {item.note && <p>{item.note}</p>}
                {item.evidence && <p className="rec-evidence">Evidence: {item.evidence}</p>}
              </li>
            ))}</ol>
          )}
        </section>
      </section>
    </div>
  );
}

function AddRecommendation({ token, onClose, onCreated }: { token: string; onClose: () => void; onCreated: () => void }) {
  const [owners, setOwners] = useState<RecommendationOwner[]>([]);
  const [sources, setSources] = useState<RecommendationSource[]>([]);
  const [source, setSource] = useState("");
  const [otherTitle, setOtherTitle] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [institution, setInstitution] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api.recommendationOwners(token).then(setOwners).catch(() => setOwners([]));
    void api.recommendationSources(token).then(setSources).catch(() => setSources([]));
  }, [token]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const picked = sources.find(item => `${item.type}:${item.id}` === source);
  const ready = (picked || (source === "other" && otherTitle.trim().length >= 3)) && recommendation.trim().length >= 5 && institution.trim().length >= 2 && ownerId;
  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await api.createRecommendation(token, {
        sourceType: picked ? picked.type : "other",
        sourceId: picked ? picked.id : null,
        sourceTitle: picked ? picked.title : otherTitle.trim(),
        recommendation: recommendation.trim(),
        targetInstitution: institution.trim(),
        ownerId,
        dueDate: dueDate || null,
      });
      onCreated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The recommendation could not be added.");
      setSaving(false);
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog" role="dialog" aria-modal="true" aria-labelledby="rec-add-title">
        <header><div><small>Recommendation register</small><h3 id="rec-add-title">Add recommendation</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <form className="rec-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label>Report
            <select value={source} onChange={event => setSource(event.target.value)} required>
              <option value="">Choose the report it comes from</option>
              {sources.some(item => item.type === "research") && <optgroup label="Research">{sources.filter(item => item.type === "research").map(item => <option key={item.id} value={`research:${item.id}`}>{item.title}</option>)}</optgroup>}
              {sources.some(item => item.type === "assignment") && <optgroup label="Assignments">{sources.filter(item => item.type === "assignment").map(item => <option key={item.id} value={`assignment:${item.id}`}>{item.title}</option>)}</optgroup>}
              <option value="other">Another report (type its title)</option>
            </select>
          </label>
          {source === "other" && <label>Report title<input value={otherTitle} maxLength={240} onChange={event => setOtherTitle(event.target.value)} /></label>}
          <label>Recommendation<textarea rows={3} value={recommendation} maxLength={4000} onChange={event => setRecommendation(event.target.value)} /></label>
          <label>Receiving institution<input value={institution} maxLength={200} placeholder="Ministry, department or agency expected to act" onChange={event => setInstitution(event.target.value)} /></label>
          <div className="rec-form-row">
            <label>PSC officer following up
              <select value={ownerId} onChange={event => setOwnerId(event.target.value)} required>
                <option value="">Choose an officer</option>
                {owners.map(item => <option key={item.id} value={item.id}>{item.name} — {item.role}{item.division ? `, ${item.division}` : ""}</option>)}
              </select>
            </label>
            <label>Due date<input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} /></label>
          </div>
          {error && <p className="report-error" role="alert">{error}</p>}
          <footer><button type="button" onClick={onClose}>Cancel</button><button title={whyDisabled(!ready || saving, [saving, "Please wait: saving."], [!ready, "Fill in the required fields first."])} type="submit" className="rec-primary" disabled={!ready || saving}>{saving ? "Adding…" : "Add recommendation"}</button></footer>
        </form>
      </section>
    </div>
  );
}
