import { whyDisabled } from "../../../components/whyDisabled";
import { useEffect, useRef, useState } from "react";
import { api, type ResearchInstrument } from "../../../api";

// Feature 9: questionnaires, interview guides and other data collection instruments for a
// research project, with versioned files and fieldwork progress.

const TYPES = ["Questionnaire", "Interview guide", "Focus group guide", "Observation checklist", "Data template", "Other"];
const stamp = (value: string) => new Date(value).toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" });
const NEXT: Record<string, { status: ResearchInstrument["status"]; label: string } | null> = {
  "Draft": { status: "Approved for use", label: "Approve for use" },
  "Approved for use": { status: "In the field", label: "Start fieldwork" },
  "In the field": { status: "Closed", label: "Close fieldwork" },
  "Closed": null,
};

export default function ResearchInstrumentsPanel({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<ResearchInstrument[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: "", instrumentType: "Questionnaire", targetResponses: "" });
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [countFor, setCountFor] = useState<string | null>(null);
  const [countValue, setCountValue] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const apply = (result: { canEdit?: boolean; canApprove?: boolean; instruments: ResearchInstrument[] }) => {
    setItems(result.instruments);
    if (result.canEdit !== undefined) setCanEdit(result.canEdit);
    if (result.canApprove !== undefined) setCanApprove(result.canApprove);
  };
  useEffect(() => { void api.researchInstruments(projectId).then(apply).catch((reason) => setError(reason instanceof Error ? reason.message : "Instruments could not be loaded.")); }, [projectId]);
  const run = async (label: string, action: () => Promise<{ instruments: ResearchInstrument[] }>) => {
    setBusy(label);
    setError("");
    try { apply(await action()); return true; } catch (reason) { setError(reason instanceof Error ? reason.message : "The change could not be saved."); return false; } finally { setBusy(""); }
  };

  return (
    <section className="research-instruments" aria-labelledby="research-instruments-title">
      <header>
        <div>
          <h3 id="research-instruments-title">Data collection instruments</h3>
          <p>Questionnaires, interview guides and other tools used to collect data, with each version kept. A research manager approves an instrument before fieldwork starts.</p>
        </div>
        {canEdit && <button type="button" className="rec-primary" onClick={() => setAdding((v) => !v)}>{adding ? "Cancel" : "Add instrument"}</button>}
      </header>
      {adding && (
        <form className="rec-form research-instruments-new" onSubmit={(event) => {
          event.preventDefault();
          if (form.title.trim().length < 3) return;
          void run("add", () => api.addResearchInstrument(projectId, { title: form.title.trim(), instrumentType: form.instrumentType, targetResponses: form.targetResponses ? Number(form.targetResponses) : null, notes: "" }))
            .then((ok) => { if (ok) { setAdding(false); setForm({ title: "", instrumentType: "Questionnaire", targetResponses: "" }); } });
        }}>
          <label>Name<input value={form.title} maxLength={240} placeholder="e.g. County HR officer questionnaire" onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
          <div className="rec-form-row">
            <label>Type<select value={form.instrumentType} onChange={(event) => setForm({ ...form, instrumentType: event.target.value })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>Responses needed<input type="number" min={1} value={form.targetResponses} onChange={(event) => setForm({ ...form, targetResponses: event.target.value })} /></label>
          </div>
          <footer><button title={whyDisabled(busy === "add" || form.title.trim().length < 3, [busy === "add", "Please wait: the last action is still finishing."], [form.title.trim().length < 3, "Enter a title of at least 3 characters."])} type="submit" className="rec-primary" disabled={busy === "add" || form.title.trim().length < 3}>Add instrument</button></footer>
        </form>
      )}
      {error && <p className="report-error" role="alert">{error}</p>}
      {items.length === 0 ? <p className="rec-empty">No instruments yet.{canEdit ? " Add the questionnaire or interview guide this study will use." : ""}</p> : (
        <ul className="research-instruments-list">
          {items.map((item) => {
            const next = NEXT[item.status];
            const latest = item.versions[0];
            const share = item.target_responses ? Math.min(100, Math.round((item.collected_responses / item.target_responses) * 100)) : null;
            const needsApprover = next?.status === "Approved for use" && !canApprove;
            return (
              <li key={item.id}>
                <div className="research-instruments-main">
                  <strong>{item.title}</strong>
                  <span>{item.instrument_type}{latest ? ` · version ${latest.version_number} (${stamp(latest.created_at)})` : " · no file yet"}{item.approved_by_name ? ` · approved by ${item.approved_by_name}` : ""}</span>
                  {item.target_responses !== null && (
                    <div className="research-instruments-progress">
                      <div className="work-plan-meter" role="img" aria-label={`${item.collected_responses} of ${item.target_responses} responses`}><i style={{ width: `${share}%` }} /></div>
                      <small>{item.collected_responses} of {item.target_responses} responses</small>
                    </div>
                  )}
                </div>
                <span className="rec-status" data-status={item.status === "Closed" ? "implemented" : item.status === "In the field" ? "in-progress" : item.status === "Approved for use" ? "approved" : "draft"}>{item.status}</span>
                <div className="research-instruments-actions">
                  {latest && <button type="button" onClick={() => void api.downloadResearchInstrument(projectId, item.id, latest.id, latest.original_name).catch((reason) => setError(reason instanceof Error ? reason.message : "Download failed."))}>Download</button>}
                  {canEdit && !["In the field", "Closed"].includes(item.status) && <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" disabled={!!busy} onClick={() => { setUploadFor(item.id); fileRef.current?.click(); }}>{latest ? "Upload new version" : "Upload file"}</button>}
                  {canEdit && item.status === "In the field" && (
                    <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" disabled={!!busy} onClick={() => { setCountFor(item.id); setCountValue(String(item.collected_responses)); }}>Record responses</button>
                  )}
                  {canEdit && next && !needsApprover && (
                    <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="button" className="rec-primary" disabled={!!busy} onClick={() => void run("status", () => api.updateResearchInstrument(projectId, item.id, { status: next.status }))}>{next.label}</button>
                  )}
                  {needsApprover && <small className="research-instruments-hint">Waiting for a research manager to approve</small>}
                </div>
                {countFor === item.id && (
                  <form className="research-instruments-inline" onSubmit={(event) => {
                    event.preventDefault();
                    const count = Number(countValue);
                    if (!Number.isInteger(count) || count < 0) { setError("Enter a whole number of responses."); return; }
                    void run("count", () => api.updateResearchInstrument(projectId, item.id, { collectedResponses: count })).then((ok) => { if (ok) setCountFor(null); });
                  }}>
                    <label>Responses collected so far<input type="number" min={0} autoFocus value={countValue} onChange={(event) => setCountValue(event.target.value)} /></label>
                    <button type="button" onClick={() => setCountFor(null)}>Cancel</button>
                    <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="submit" className="rec-primary" disabled={!!busy}>Save</button>
                  </form>
                )}
                {pendingFile && uploadFor === item.id && (
                  <form className="research-instruments-inline" onSubmit={(event) => {
                    event.preventDefault();
                    const file = pendingFile;
                    void run("upload", () => api.uploadResearchInstrumentVersion(projectId, item.id, file, changeNote.trim())).then((ok) => { if (ok) { setPendingFile(null); setChangeNote(""); } });
                  }}>
                    <span className="research-instruments-file">{pendingFile.name}</span>
                    <label>What changed (optional)<input autoFocus value={changeNote} maxLength={1000} onChange={(event) => setChangeNote(event.target.value)} /></label>
                    <button type="button" onClick={() => { setPendingFile(null); setChangeNote(""); }}>Cancel</button>
                    <button title={whyDisabled(!!busy, [!!busy, "Please wait: the last action is still finishing."])} type="submit" className="rec-primary" disabled={!!busy}>{busy === "upload" ? "Uploading…" : "Upload"}</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <input ref={fileRef} type="file" hidden accept=".pdf,.docx,.txt,.md" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || !uploadFor) return;
        setPendingFile(file);
        setChangeNote("");
      }} />
    </section>
  );
}
