import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useMemo, useState } from "react";
import { api, type StaffTrainingEntry } from "../../api";
import { confirmAction } from "../../components/ConfirmAction";

// Feature 11: training and qualifications register, with expiry warnings for planning.

const TYPES = ["Course", "Certification", "Workshop", "Conference", "Degree", "Other"];
const day = (value: string | null | undefined) => {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : value;
};
type Person = { id: string; name: string; role: string; division: string };
type Form = { userId: string; title: string; trainingType: string; provider: string; completedOn: string; expiresOn: string; certificateRef: string; notes: string };

export default function StaffTrainingRegister({ currentUserId }: { currentUserId: string }) {
  const [entries, setEntries] = useState<StaffTrainingEntry[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [seesTeam, setSeesTeam] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [person, setPerson] = useState("all");
  const [state, setState] = useState("all");
  const [editing, setEditing] = useState<StaffTrainingEntry | "new" | null>(null);

  const load = async () => {
    try {
      const result = await api.staffTraining();
      setEntries(result.entries);
      setPeople(result.people);
      setSeesTeam(result.seesTeam);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The training register could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const visible = useMemo(() => entries.filter((entry) =>
    (person === "all" || entry.user_id === person) && (state === "all" || entry.expiry_state === state)), [entries, person, state]);
  const expired = entries.filter((e) => e.expiry_state === "Expired").length;
  const expiring = entries.filter((e) => e.expiry_state === "Expiring soon").length;

  return (
    <section className="recommendation-tracker staff-training">
      <div className="rec-head">
        <div>
          <h3>Training and qualifications</h3>
          <p>{seesTeam ? "Training and certifications for you and the people in your reporting line. Expired and soon-to-expire certifications are listed first, so they can be renewed before work depends on them." : "Your training and certifications. Add them as you complete them."}</p>
        </div>
        <button type="button" className="rec-primary" onClick={() => setEditing("new")}>Add training</button>
      </div>
      <div className="rec-figures" aria-label="Training summary">
        <button type="button" data-tone="declined" aria-pressed={state === "all"} onClick={() => setState("all")}><strong>{entries.length}</strong><span>Entries</span></button>
        <button type="button" data-tone="overdue" aria-pressed={state === "Expired"} onClick={() => setState("Expired")}><strong>{expired}</strong><span>Expired</span></button>
        <button type="button" data-tone="open" aria-pressed={state === "Expiring soon"} onClick={() => setState("Expiring soon")}><strong>{expiring}</strong><span>Expiring within 90 days</span></button>
        <div data-tone="implemented"><strong>{new Set(entries.map((e) => e.user_id)).size}</strong><span>People with training recorded</span></div>
      </div>
      {seesTeam && (
        <div className="rec-toolbar">
          <label className="staff-training-filter">Person
            <select value={person} onChange={(event) => setPerson(event.target.value)}>
              <option value="all">Everyone</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.role}</option>)}
            </select>
          </label>
        </div>
      )}
      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="rec-empty">Loading training…</p> : visible.length === 0 ? (
        <div className="rec-empty"><strong>{entries.length ? "Nothing matches this view." : "No training recorded yet."}</strong><span>Use “Add training” to record a course, certification or workshop.</span></div>
      ) : (
        <div className="rec-table-wrap">
          <table className="rec-table">
            <thead><tr>{seesTeam && <th scope="col">Person</th>}<th scope="col">Training</th><th scope="col">Completed</th><th scope="col">Expires</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {visible.map((entry) => (
                <tr key={entry.id} data-status={entry.expiry_state === "Expired" ? "overdue" : undefined} onClick={() => setEditing(entry)}>
                  {seesTeam && <td>{entry.user_name}<small className="rec-sub">{entry.user_role}</small></td>}
                  <td><button type="button" className="rec-row-open" onClick={(event) => { event.stopPropagation(); setEditing(entry); }}>{entry.title}</button><small>{[entry.training_type, entry.provider].filter(Boolean).join(" · ")}</small></td>
                  <td>{day(entry.completed_day)}</td>
                  <td>{day(entry.expires_day)}</td>
                  <td><span className="rec-status" data-status={entry.expiry_state === "Expired" ? "overdue" : entry.expiry_state === "Expiring soon" ? "in-progress" : "implemented"}>{entry.expiry_state}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <TrainingEditor
          entry={editing === "new" ? null : editing}
          people={seesTeam ? people : people.filter((p) => p.id === currentUserId)}
          currentUserId={currentUserId}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void load(); }}
        />
      )}
    </section>
  );
}

function TrainingEditor({ entry, people, currentUserId, onClose, onSaved }: { entry: StaffTrainingEntry | null; people: Person[]; currentUserId: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Form>(() => entry ? {
    userId: entry.user_id, title: entry.title, trainingType: entry.training_type, provider: entry.provider,
    completedOn: entry.completed_day || "", expiresOn: entry.expires_day || "", certificateRef: entry.certificate_ref, notes: entry.notes,
  } : { userId: currentUserId, title: "", trainingType: "Course", provider: "", completedOn: "", expiresOn: "", certificateRef: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const set = (key: keyof Form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const body = { ...form, title: form.title.trim(), completedOn: form.completedOn || null, expiresOn: form.expiresOn || null };
      if (entry) await api.updateStaffTraining(entry.id, body); else await api.addStaffTraining(body);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The training could not be saved.");
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!entry || !(await confirmAction({ title: "Remove this entry?", message: `“${entry.title}” is removed from the training register.`, confirmLabel: "Remove entry", tone: "danger" }))) return;
    setBusy(true);
    try { await api.deleteStaffTraining(entry.id); onSaved(); } catch (reason) { setError(reason instanceof Error ? reason.message : "The entry could not be removed."); setBusy(false); }
  };
  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog" role="dialog" aria-modal="true" aria-labelledby="training-editor-title">
        <header><div><small>Training register</small><h3 id="training-editor-title">{entry ? "Edit training" : "Add training"}</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <form className="rec-form" onSubmit={(event) => { event.preventDefault(); if (form.title.trim().length >= 3) void save(); }}>
          {people.length > 1 && <label>Person<select value={form.userId} onChange={set("userId")}>{people.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.role}</option>)}</select></label>}
          <label>Training or qualification<input value={form.title} maxLength={240} placeholder="e.g. Research Ethics Certification" onChange={set("title")} /></label>
          <div className="rec-form-row">
            <label>Type<select value={form.trainingType} onChange={set("trainingType")}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>Provider<input value={form.provider} maxLength={200} onChange={set("provider")} /></label>
          </div>
          <div className="rec-form-row">
            <label>Completed on<input type="date" value={form.completedOn} onChange={set("completedOn")} /></label>
            <label>Expires on<input type="date" value={form.expiresOn} min={form.completedOn || undefined} onChange={set("expiresOn")} /></label>
          </div>
          <label>Certificate number<input value={form.certificateRef} maxLength={120} onChange={set("certificateRef")} /></label>
          {error && <p className="report-error" role="alert">{error}</p>}
          <footer>
            {entry && <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" className="proposal-decline" disabled={busy} onClick={() => void remove()}>Remove</button>}
            <button type="button" onClick={onClose}>Cancel</button>
            <button title={whyDisabled(busy || form.title.trim().length < 3, [busy, "Please wait: saving."], [form.title.trim().length < 3, "Enter a title of at least 3 characters."])} type="submit" className="rec-primary" disabled={busy || form.title.trim().length < 3}>{busy ? "Saving…" : "Save"}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
