import { useEffect, useState } from "react";
import { api, type PublicResearchSubmission } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import { showActionToast } from "../../components/actionToast";

const stamp = (value: string) => new Date(value).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Research requests, proposals and feedback sent from the public form on the sign-in page, for triage. */
export default function PublicSubmissionsPanel({ onLogged }: { onLogged: () => void }) {
  const [rows, setRows] = useState<PublicResearchSubmission[]>([]);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [showHandled, setShowHandled] = useState(false);

  const load = async () => {
    try {
      // Feedback has its own inbox (the Feedback tab); this list is requests and proposals.
      setRows((await api.publicResearchSubmissions()).filter((row) => row.kind !== "Feedback"));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Public submissions could not be loaded.");
    }
  };
  useEffect(() => { void load(); }, []);

  const waiting = rows.filter((row) => row.status === "New");
  const shown = showHandled ? rows : waiting;
  const act = async (row: PublicResearchSubmission, action: "log" | "decline" | "acknowledge") => {
    setBusy(true);
    setError("");
    try {
      if (action === "log") {
        const result = await api.logPublicResearchSubmission(row.id);
        showActionToast(`${row.reference} logged as research request ${result.requestReference}. Triage it below.`);
        onLogged();
      } else if (action === "acknowledge") {
        await api.acknowledgePublicResearchSubmission(row.id, note.trim());
        showActionToast(`${row.reference} marked as read.`);
      } else {
        await api.declinePublicResearchSubmission(row.id, note.trim());
        showActionToast(`${row.reference} declined.`);
      }
      setOpenId(null);
      setNote("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The submission could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="public-submissions" aria-labelledby="public-submissions-title">
      <header>
        <div>
          <h4 id="public-submissions-title">Public submissions <b>{waiting.length}</b></h4>
          <p>Sent from the form on the sign-in page. Log a good request or proposal as a research request and triage it as usual, or decline it. Read feedback and mark it as read.</p>
        </div>
        <label className="public-submissions-toggle">
          <input type="checkbox" checked={showHandled} onChange={(event) => setShowHandled(event.target.checked)} /> Show handled
        </label>
      </header>
      {error && <p className="report-error" role="alert">{error}</p>}
      {!shown.length && <p className="public-submissions-empty">{showHandled ? "No public submissions yet." : "No public submissions are waiting."}</p>}
      <ul>
        {shown.map((row) => {
          const open = openId === row.id;
          return (
            <li key={row.id} className={`status-${row.status.toLowerCase()}`}>
              <button type="button" className="public-submission-row" aria-expanded={open} onClick={() => { setOpenId(open ? null : row.id); setNote(""); }}>
                <span className={`public-submission-kind kind-${row.kind.toLowerCase()}`}>{row.kind}</span>
                <span className="public-submission-main"><strong>{row.title}</strong><small>{row.reference} · {row.organisation} · {stamp(row.created_at)}</small></span>
                <span className="public-submission-status">{row.status === "Logged" ? `Logged as ${row.request_reference || "a request"}` : row.status === "Acknowledged" ? "Read" : row.status}</span>
              </button>
              {open && (
                <div className="public-submission-detail">
                  <p className="public-submission-text">{row.description}</p>
                  <dl>
                    <div><dt>From</dt><dd>{row.submitter_name}, {row.organisation}</dd></div>
                    <div><dt>Email</dt><dd>{row.email}</dd></div>
                    {row.phone && <div><dt>Phone</dt><dd>{row.phone}</dd></div>}
                    {row.status !== "New" && <div><dt>Handled by</dt><dd>{row.decided_by_name || "—"}{row.decision_note ? ` · ${row.decision_note}` : ""}</dd></div>}
                  </dl>
                  {row.status === "New" && row.kind === "Feedback" && (
                    <div className="public-submission-actions">
                      <label>Note (optional)
                        <input value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Passed to the report team" />
                      </label>
                      <button type="button" className="rec-primary" disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} onClick={() => void act(row, "acknowledge")}>Mark as read</button>
                    </div>
                  )}
                  {row.status === "New" && row.kind !== "Feedback" && (
                    <div className="public-submission-actions">
                      <button type="button" className="rec-primary" disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} onClick={() => void act(row, "log")}>Log as research request</button>
                      <label>Reason if declining
                        <input value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Outside the Commission's mandate" />
                      </label>
                      <button type="button" className="proposal-decline" disabled={busy || note.trim().length < 3} title={whyDisabled(busy || note.trim().length < 3, [busy, "Please wait: the last action is still finishing."], [note.trim().length < 3, "Say why it is declined first."])} onClick={() => void act(row, "decline")}>Decline</button>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
