import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useMemo, useState } from "react";
import { api, type WorkPlanLink, type WorkPlanTarget } from "../../api";
import { confirmAction } from "../../components/ConfirmAction";

// Feature 7: annual work plan targets per directorate, with progress counted from linked
// assignments and research projects that are completed.

type Props = { directorates: string[] };
const day = (value: string | null | undefined) => {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : value;
};

// "Behind" when less of the target is done than of the year (or of the time to the due date).
const pace = (target: WorkPlanTarget) => {
  if (target.status !== "Active") return target.status;
  const done = target.completed / target.target_value;
  if (done >= 1) return "Target reached";
  const end = target.due_day ? new Date(`${target.due_day}T23:59:59+03:00`) : new Date(`${target.plan_year}-12-31T23:59:59+03:00`);
  const start = new Date(`${target.plan_year}-01-01T00:00:00+03:00`);
  const elapsed = Math.min(1, Math.max(0, (Date.now() - start.getTime()) / (end.getTime() - start.getTime())));
  return done + 0.1 >= elapsed ? "On track" : "Behind";
};

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export default function WorkPlanTargets({ directorates }: Props) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [years, setYears] = useState<number[]>([]);
  const [targets, setTargets] = useState<WorkPlanTarget[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [canLink, setCanLink] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = async (forYear = year) => {
    setLoading(true);
    try {
      const result = await api.workPlan(forYear);
      setTargets(result.targets);
      setYears(result.years);
      setCanEdit(result.canEdit);
      setCanLink(result.canLink);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The work plan could not be loaded.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(year); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [year]);
  const replace = (next: WorkPlanTarget) => setTargets((current) => (current.some((t) => t.id === next.id) ? current.map((t) => (t.id === next.id ? next : t)) : [...current, next]));

  const groups = useMemo(() => {
    const map = new Map<string, WorkPlanTarget[]>();
    for (const target of targets) map.set(target.directorate, [...(map.get(target.directorate) || []), target]);
    return [...map.entries()];
  }, [targets]);
  const active = targets.filter((t) => t.status === "Active");
  const behind = active.filter((t) => pace(t) === "Behind").length;
  const reached = targets.filter((t) => t.completed >= t.target_value || t.status === "Achieved").length;
  const yearOptions = [...new Set([new Date().getFullYear() + 1, new Date().getFullYear(), ...years])].sort((a, b) => b - a);
  const openTarget = targets.find((t) => t.id === openId) || null;

  return (
    <div className="recommendation-tracker work-plan">
      <div className="rec-head">
        <div>
          <h3>Work plan {year}</h3>
          <p>Each directorate's targets for the year. Link assignments and research to a target; progress counts the linked work that is completed.</p>
        </div>
        <div className="work-plan-head-actions">
          <label className="work-plan-year"><span>Year</span><select value={year} onChange={(event) => setYear(Number(event.target.value))}>{yearOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          {canEdit && <button type="button" className="rec-primary" onClick={() => setAdding(true)}>Add target</button>}
        </div>
      </div>

      <div className="rec-figures" aria-label="Work plan summary">
        <div data-tone="open"><strong>{targets.length}</strong><span>Targets</span></div>
        <div data-tone="implemented"><strong>{reached}</strong><span>Reached</span></div>
        <div data-tone="overdue"><strong>{behind}</strong><span>Behind</span></div>
        <div data-tone="declined"><strong>{targets.reduce((sum, t) => sum + t.linked, 0)}</strong><span>Linked pieces of work</span></div>
      </div>

      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="rec-empty">Loading the work plan…</p> : !targets.length ? (
        <div className="rec-empty">
          <strong>No targets for {year} yet.</strong>
          <span>{canEdit ? "Add the directorate's targets for the year, then link assignments and research to them." : "A Director or Deputy Director sets the year's targets."}</span>
        </div>
      ) : groups.map(([directorate, items]) => (
        <section key={directorate} className="work-plan-group">
          <h4>{directorate}</h4>
          <div className="rec-table-wrap">
            <table className="rec-table work-plan-table">
              <thead><tr><th scope="col">Target</th><th scope="col">Progress</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {items.map((target) => {
                  const share = Math.min(100, Math.round((target.completed / target.target_value) * 100));
                  const state = pace(target);
                  return (
                    <tr key={target.id} data-status={state === "Behind" ? "overdue" : undefined} onClick={() => setOpenId(target.id)}>
                      <td><button type="button" className="rec-row-open" onClick={(event) => { event.stopPropagation(); setOpenId(target.id); }}>{target.title}</button><small>{target.code} · {target.measure}{target.owner_name ? ` · ${target.owner_name}` : ""}</small></td>
                      <td>
                        <div className="work-plan-meter" role="img" aria-label={`${target.completed} of ${target.target_value} completed`}><i style={{ width: `${share}%` }} /></div>
                        <small className="rec-sub">{target.completed} of {target.target_value} completed · {target.linked} linked</small>
                      </td>
                      <td>{day(target.due_day)}</td>
                      <td><span className="rec-status" data-status={state === "Behind" ? "overdue" : state === "Target reached" || state === "Achieved" ? "implemented" : state === "Dropped" ? "rejected" : "in-progress"}>{state}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {adding && <TargetEditor year={year} directorates={directorates} onClose={() => setAdding(false)} onSaved={(row) => { replace(row); setAdding(false); setOpenId(row.id); }} />}
      {openTarget && <TargetDetail target={openTarget} canEdit={canEdit} canLink={canLink} onClose={() => setOpenId(null)} onSaved={replace} />}
    </div>
  );
}

function TargetEditor({ year, directorates, onClose, onSaved }: { year: number; directorates: string[]; onClose: () => void; onSaved: (row: WorkPlanTarget) => void }) {
  const [form, setForm] = useState({ directorate: directorates[0] || "", title: "", description: "", measure: "Pieces of work completed", targetValue: "1", dueDate: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEscape(onClose);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const ready = form.directorate.trim().length >= 2 && form.title.trim().length >= 4 && Number(form.targetValue) >= 1;
  const save = async () => {
    setSaving(true);
    try {
      onSaved(await api.createWorkPlanTarget({ planYear: year, directorate: form.directorate.trim(), title: form.title.trim(), description: form.description.trim(), measure: form.measure.trim(), targetValue: Number(form.targetValue), dueDate: form.dueDate || null, ownerId: null }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The target could not be added.");
      setSaving(false);
    }
  };
  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog" role="dialog" aria-modal="true" aria-labelledby="wp-editor-title">
        <header><div><small>Work plan {year}</small><h3 id="wp-editor-title">Add target</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <form className="rec-form" onSubmit={(event) => { event.preventDefault(); if (ready) void save(); }}>
          <label>Directorate<input list="wp-directorates" value={form.directorate} onChange={set("directorate")} /><datalist id="wp-directorates">{directorates.map((item) => <option key={item} value={item} />)}</datalist></label>
          <label>Target<input value={form.title} maxLength={240} placeholder="e.g. Complete the county staffing studies" onChange={set("title")} /></label>
          <div className="rec-form-row">
            <label>Measured as<input value={form.measure} maxLength={240} onChange={set("measure")} /></label>
            <label>Number to reach<input type="number" min={1} value={form.targetValue} onChange={set("targetValue")} /></label>
          </div>
          <div className="rec-form-row">
            <label>Due date<input type="date" value={form.dueDate} onChange={set("dueDate")} /></label>
            <span />
          </div>
          <label>Notes<textarea rows={2} value={form.description} onChange={set("description")} /></label>
          {error && <p className="report-error" role="alert">{error}</p>}
          <footer><button type="button" onClick={onClose}>Cancel</button><button title={whyDisabled(!ready || saving, [saving, "Please wait: saving."], [!ready, "Fill in the required fields first."])} type="submit" className="rec-primary" disabled={!ready || saving}>{saving ? "Adding…" : "Add target"}</button></footer>
        </form>
      </section>
    </div>
  );
}

function TargetDetail({ target, canEdit, canLink, onClose, onSaved }: { target: WorkPlanTarget; canEdit: boolean; canLink: boolean; onClose: () => void; onSaved: (row: WorkPlanTarget) => void }) {
  const [links, setLinks] = useState<WorkPlanLink[]>([]);
  const [candidates, setCandidates] = useState<{ entity_type: "assignment" | "research"; entity_id: string; title: string; status: string }[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEscape(onClose);
  const refresh = () => {
    void api.workPlanLinks(target.id).then(setLinks).catch(() => setLinks([]));
    if (canLink) void api.workPlanCandidates(target.id).then(setCandidates).catch(() => setCandidates([]));
  };
  useEffect(refresh, [target.id, target.linked, canLink]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (action: () => Promise<WorkPlanTarget>) => {
    setBusy(true);
    setError("");
    try { onSaved(await action()); setPick(""); } catch (reason) { setError(reason instanceof Error ? reason.message : "The change could not be saved."); } finally { setBusy(false); }
  };
  const chosen = candidates.find((item) => `${item.entity_type}:${item.entity_id}` === pick);
  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="wp-detail-title">
        <header><div><small>{target.code} · {target.directorate}</small><h3 id="wp-detail-title">{target.title}</h3></div><button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button></header>
        <dl className="rec-facts">
          <div><dt>Measured as</dt><dd>{target.measure}</dd></div>
          <div><dt>Progress</dt><dd>{target.completed} of {target.target_value}</dd></div>
          <div><dt>Due</dt><dd>{day(target.due_day)}</dd></div>
          <div><dt>Status</dt><dd>{pace(target)}</dd></div>
        </dl>
        {target.description && <p className="rec-latest">{target.description}</p>}
        <section className="rec-history work-plan-links" aria-label="Linked work">
          <h4>Linked work ({links.length})</h4>
          {links.length === 0 ? <p>Nothing linked yet. Link the assignments and research that deliver this target.</p> : (
            <ul>{links.map((link) => (
              <li key={link.id}>
                <span className="work-plan-kind">{link.entity_type === "assignment" ? "Assignment" : "Research"}</span>
                <strong>{link.title}</strong>
                <span className="rec-status" data-status={["Completed", "Archived"].includes(link.status) ? "implemented" : "in-progress"}>{link.status}</span>
                {canLink && <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" aria-label={`Unlink ${link.title}`} disabled={busy} onClick={() => void run(() => api.unlinkWorkPlan(target.id, link.id))}>Unlink</button>}
              </li>
            ))}</ul>
          )}
        </section>
        {error && <p className="report-error proposal-error" role="alert">{error}</p>}
        {canLink && (
          <form className="rec-form" onSubmit={(event) => { event.preventDefault(); if (chosen) void run(() => api.linkWorkPlan(target.id, chosen.entity_type, chosen.entity_id)); }}>
            <label>Link work
              <select value={pick} onChange={(event) => setPick(event.target.value)}>
                <option value="">Choose an assignment or research project</option>
                <optgroup label="Assignments">{candidates.filter((c) => c.entity_type === "assignment").map((c) => <option key={c.entity_id} value={`assignment:${c.entity_id}`}>{c.title} ({c.status})</option>)}</optgroup>
                <optgroup label="Research">{candidates.filter((c) => c.entity_type === "research").map((c) => <option key={c.entity_id} value={`research:${c.entity_id}`}>{c.title} ({c.status})</option>)}</optgroup>
              </select>
            </label>
            <footer>
              {canEdit && target.status === "Active" && <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" className="proposal-decline" disabled={busy} onClick={async () => { if ((await confirmAction({ title: "Drop this target?", message: "It stays on the work plan, marked Dropped.", confirmLabel: "Drop target", tone: "normal" }))) void run(() => api.updateWorkPlanTarget(target.id, { status: "Dropped" })); }}>Drop target</button>}
              {canEdit && target.status !== "Active" && <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" disabled={busy} onClick={() => void run(() => api.updateWorkPlanTarget(target.id, { status: "Active" }))}>Make active again</button>}
              <button title={whyDisabled(busy || !chosen, [busy, "Please wait: the last action is still finishing."], [!chosen, "Choose the work to link first."])} type="submit" className="rec-primary" disabled={busy || !chosen}>Link</button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
