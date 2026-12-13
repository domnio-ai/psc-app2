import { useEffect, useMemo, useState } from "react";
import { api, type PublicFeedback, type PublicFeedbackEvent, type PublicFeedbackStatus } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import { showActionToast } from "../../components/actionToast";
import "./feedback-inbox.css";

type Filter = "Waiting" | "Responded" | "Closed" | "All";
type Detail = PublicFeedback & { events: PublicFeedbackEvent[] };

const stamp = (value?: string | null) => value
  ? new Date(value).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
  : "";
const STATUS_LABEL: Record<PublicFeedbackStatus, string> = {
  New: "New", Assigned: "Assigned", Responded: "Replied", Closed: "Closed", Acknowledged: "Closed",
};
const waiting = (row: PublicFeedback) => row.status === "New" || row.status === "Assigned";
const closed = (row: PublicFeedback) => row.status === "Closed" || row.status === "Acknowledged";
const ACTION_LABEL: Record<PublicFeedbackEvent["action"], string> = {
  Assigned: "Assigned", Note: "Note", Responded: "Replied", Closed: "Closed", Reopened: "Reopened",
};

/**
 * Feedback from the public (the sign-in page's "Talk to us" form): New -> Assigned -> Replied -> Closed.
 * Managers see all of it and assign it; an officer sees what is assigned to them.
 */
export default function FeedbackInbox({ token, focusId, focusKey, userId, onCount }: {
  token: string;
  /** A feedback item to open (from a notification). */
  focusId?: string | null;
  focusKey?: number;
  userId?: string | null;
  onCount?: (waiting: number) => void;
}) {
  const [rows, setRows] = useState<PublicFeedback[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [emailReady, setEmailReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("Waiting");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [assignees, setAssignees] = useState<{ id: string; name: string; role: string }[]>([]);
  const [assignTo, setAssignTo] = useState("");
  const [assignNote, setAssignNote] = useState("");
  const [reply, setReply] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [note, setNote] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const result = await api.publicFeedback(token);
      setRows(result.rows);
      setCanManage(result.canManage);
      setEmailReady(result.emailReady);
      setError("");
      // Waiting for you: new feedback for managers, and anything assigned to you and not yet answered.
      onCount?.(result.rows.filter((row) => (result.canManage && row.status === "New") || (row.status === "Assigned" && row.assigned_to === userId)).length);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Feedback could not be loaded.");
    } finally {
      setLoaded(true);
    }
  };
  const loadDetail = async (id: string) => {
    try {
      setDetail(await api.publicFeedbackItem(token, id));
    } catch (cause) {
      setDetail(null);
      setError(cause instanceof Error ? cause.message : "This feedback could not be opened.");
    }
  };

  useEffect(() => { void load(); }, [token]);
  useEffect(() => {
    if (canManage && !assignees.length) api.publicFeedbackAssignees(token).then(setAssignees).catch(() => {});
  }, [canManage, token]);
  // Opened from a notification: show that item whatever the filter.
  useEffect(() => {
    if (!focusId) return;
    setFilter("All");
    setSelectedId(focusId);
  }, [focusId, focusKey]);
  useEffect(() => {
    setReply(""); setNote(""); setCloseNote(""); setAssignNote(""); setSendEmail(true);
    if (selectedId) void loadDetail(selectedId); else setDetail(null);
  }, [selectedId]);
  useEffect(() => { setAssignTo(detail?.assigned_to || ""); }, [detail?.id, detail?.assigned_to]);

  const shown = useMemo(() => rows.filter((row) =>
    filter === "All" ? true : filter === "Waiting" ? waiting(row) : filter === "Responded" ? row.status === "Responded" : closed(row)), [rows, filter]);
  const counts = {
    Waiting: rows.filter(waiting).length,
    Responded: rows.filter((row) => row.status === "Responded").length,
    Closed: rows.filter(closed).length,
    All: rows.length,
  };

  const act = async (work: () => Promise<string | void>) => {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      const message = await work();
      if (message) showActionToast(message);
      await Promise.all([load(), loadDetail(detail.id)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The feedback could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  const isClosed = detail ? closed(detail) : false;
  const mine = detail ? detail.assigned_to === userId : false;
  const canWork = Boolean(detail) && !isClosed && (canManage || mine);

  return (
    <section className="feedback-inbox" aria-label="Public feedback inbox">
      <header className="feedback-inbox-head">
        <p className="feedback-inbox-lead">{canManage
          ? "Assign each item to an officer, who replies to the sender and closes it."
          : "Feedback assigned to you. Reply to the sender, then close it."}</p>
        <div className="feedback-inbox-filters" role="group" aria-label="Show feedback">
          {(["Waiting", "Responded", "Closed", "All"] as Filter[]).map((item) => (
            <button key={item} type="button" className={filter === item ? "active" : ""} aria-pressed={filter === item} onClick={() => setFilter(item)}>
              {item === "Responded" ? "Replied" : item}<b>{counts[item]}</b>
            </button>
          ))}
        </div>
      </header>
      {error && <p className="report-error" role="alert">{error}</p>}

      <div className="feedback-inbox-body">
        <ul className="feedback-inbox-list" aria-label="Feedback">
          {!shown.length && loaded && (
            <li className="feedback-inbox-empty">
              {filter === "Waiting" ? (canManage ? "No feedback is waiting." : "No feedback is waiting for you.") : "Nothing here."}
            </li>
          )}
          {shown.map((row) => (
            <li key={row.id}>
              <button type="button" className={`feedback-inbox-row${row.id === selectedId ? " active" : ""}`} aria-current={row.id === selectedId} onClick={() => setSelectedId(row.id)}>
                <span className={`feedback-status status-${row.status.toLowerCase()}`}>{STATUS_LABEL[row.status]}</span>
                <strong>{row.title}</strong>
                <small>{row.reference} · {row.anonymous ? "Anonymous" : row.organisation} · {stamp(row.created_at)}</small>
                <small className="feedback-inbox-owner">{row.assigned_to_name ? `With ${row.assigned_to_name}` : "Not assigned yet"}{row.note_count ? ` · ${row.note_count} note${row.note_count === 1 ? "" : "s"}` : ""}</small>
              </button>
            </li>
          ))}
        </ul>

        <div className="feedback-inbox-detail">
          {!detail ? (
            <div className="feedback-inbox-placeholder">{rows.length ? "Choose feedback on the left to read it." : loaded ? "No feedback has arrived yet." : "Loading feedback…"}</div>
          ) : (
            <article aria-labelledby="feedback-detail-title">
              <header className="feedback-detail-head">
                <span className={`feedback-status status-${detail.status.toLowerCase()}`}>{STATUS_LABEL[detail.status]}</span>
                <h4 id="feedback-detail-title">{detail.title}</h4>
                <small>{detail.reference} · received {stamp(detail.created_at)}</small>
              </header>
              <p className="feedback-detail-text">{detail.description}</p>
              <dl className="feedback-detail-from">
                {detail.anonymous ? (
                  <div><dt>From</dt><dd>Anonymous{detail.organisation && detail.organisation !== "Not given" ? `, ${detail.organisation}` : ""}</dd></div>
                ) : (<>
                  <div><dt>From</dt><dd>{detail.submitter_name}, {detail.organisation}</dd></div>
                  <div><dt>Email</dt><dd><a href={`mailto:${detail.email}`}>{detail.email}</a></dd></div>
                  {detail.phone && <div><dt>Phone</dt><dd>{detail.phone}</dd></div>}
                </>)}
                <div><dt>Handled by</dt><dd>{detail.assigned_to_name || "Not assigned yet"}</dd></div>
              </dl>

              {canManage && !isClosed && (
                <section className="feedback-step">
                  <h5>{detail.assigned_to ? "Reassign" : "Assign to an officer"}</h5>
                  <div className="feedback-step-row">
                    <select aria-label="Officer" value={assignTo} onChange={(event) => setAssignTo(event.target.value)}>
                      <option value="">Choose an officer</option>
                      {assignees.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.role}</option>)}
                    </select>
                    <input aria-label="Note for the officer" value={assignNote} maxLength={2000} onChange={(event) => setAssignNote(event.target.value)} placeholder="Note for the officer (optional)" />
                    <button type="button" className="primary"
                      disabled={busy || !assignTo || assignTo === detail.assigned_to}
                      title={whyDisabled(busy || !assignTo || assignTo === detail.assigned_to, [busy, "Please wait: saving."], [!assignTo, "Choose an officer first."], [assignTo === detail.assigned_to, "Already assigned to this officer."])}
                      onClick={() => void act(async () => {
                        await api.assignPublicFeedback(token, detail.id, assignTo, assignNote.trim());
                        setAssignNote("");
                        return `${detail.reference} assigned to ${assignees.find((person) => person.id === assignTo)?.name || "the officer"}.`;
                      })}>{detail.assigned_to ? "Reassign" : "Assign"}</button>
                  </div>
                </section>
              )}

              {detail.response_text && (
                <section className="feedback-reply-sent">
                  <h5>Reply {detail.reply_delivery === "Emailed" ? "emailed to the sender" : "recorded (send it yourself)"}</h5>
                  <p>{detail.response_text}</p>
                  <small>{detail.responded_by_name} · {stamp(detail.responded_at)}</small>
                </section>
              )}

              {canWork && detail.anonymous && (
                <p className="feedback-anonymous-note">Sent anonymously, so there is no one to reply to. Add a note on what was done, then close it.</p>
              )}
              {canWork && !detail.anonymous && (
                <section className="feedback-step">
                  <h5>{detail.response_text ? "Send another reply" : "Reply to the sender"}</h5>
                  <textarea rows={4} aria-label="Reply" value={reply} maxLength={6000} onChange={(event) => setReply(event.target.value)} placeholder={`Dear ${detail.submitter_name}, thank you for your feedback…`} />
                  <label className="feedback-email-choice">
                    <input type="checkbox" checked={sendEmail && emailReady} disabled={!emailReady} onChange={(event) => setSendEmail(event.target.checked)} />
                    <span>{emailReady ? `Email this reply to ${detail.email}` : "Email is not set up: the reply is recorded and you send it yourself."}</span>
                  </label>
                  <div className="feedback-step-actions">
                    <button type="button" className="primary"
                      disabled={busy || reply.trim().length < 10}
                      title={whyDisabled(busy || reply.trim().length < 10, [busy, "Please wait: saving."], [reply.trim().length < 10, "Write a reply of at least 10 characters."])}
                      onClick={() => void act(async () => {
                        const result = await api.respondPublicFeedback(token, detail.id, reply.trim(), sendEmail && emailReady);
                        setReply("");
                        if (result.warning) setError(result.warning);
                        return result.delivery === "Emailed" ? "Reply emailed to the sender." : "Reply recorded.";
                      })}>{sendEmail && emailReady ? "Send reply" : "Record reply"}</button>
                  </div>
                </section>
              )}

              {canWork && (
                <section className="feedback-step feedback-step-quiet">
                  <h5>Internal note</h5>
                  <div className="feedback-step-row">
                    <input aria-label="Internal note" value={note} maxLength={4000} onChange={(event) => setNote(event.target.value)} placeholder="Only staff see notes" />
                    <button type="button" className="secondary"
                      disabled={busy || note.trim().length < 2}
                      title={whyDisabled(busy || note.trim().length < 2, [busy, "Please wait: saving."], [note.trim().length < 2, "Write the note first."])}
                      onClick={() => void act(async () => { await api.notePublicFeedback(token, detail.id, note.trim()); setNote(""); return "Note added."; })}>Add note</button>
                  </div>
                </section>
              )}

              {canWork && (
                <section className="feedback-step feedback-step-quiet">
                  <h5>Close</h5>
                  <div className="feedback-step-row">
                    <input aria-label="Closing note" value={closeNote} maxLength={2000} onChange={(event) => setCloseNote(event.target.value)} placeholder={detail.response_text ? "Closing note (optional)" : "Why it is closed without a reply (optional)"} />
                    <button type="button" className="secondary"
                      disabled={busy}
                      title={whyDisabled(busy, [busy, "Please wait: saving."])}
                      onClick={() => void act(async () => { await api.closePublicFeedback(token, detail.id, closeNote.trim()); return `${detail.reference} closed.`; })}>Close feedback</button>
                  </div>
                </section>
              )}

              {isClosed && canManage && (
                <div className="feedback-step-actions">
                  <button type="button" className="secondary" disabled={busy} title={whyDisabled(busy, [busy, "Please wait: saving."])}
                    onClick={() => void act(async () => { await api.reopenPublicFeedback(token, detail.id); return `${detail.reference} reopened.`; })}>Reopen</button>
                </div>
              )}

              <section className="feedback-history" aria-label="History">
                <h5>History</h5>
                <ol>
                  <li><b>Received</b><span>{stamp(detail.created_at)}</span><p>From {detail.submitter_name}, {detail.organisation}</p></li>
                  {detail.events.map((event) => (
                    <li key={event.id} className={`event-${event.action.toLowerCase()}`}>
                      <b>{ACTION_LABEL[event.action]}</b><span>{event.user_name || "REDESY"} · {stamp(event.created_at)}</span>
                      {event.body && <p>{event.body}</p>}
                    </li>
                  ))}
                </ol>
              </section>
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
