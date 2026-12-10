import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useState } from "react";
import { api, type ReportCommentArea, type ReportCommentThread } from "../../api";

// Feature 5: review comments anchored to a passage. Select text in the report, write a comment;
// people working on the report reply and resolve. Clicking a quote selects that passage.

type Props = {
  area: ReportCommentArea;
  id: string;
  sectionTitle?: string;
  /** Text currently selected in the editor or reader, used as the comment's passage. */
  getSelectedText: () => string;
  /** Select the quoted passage in the document (editors). */
  onShowPassage?: (quote: string) => void;
  onCountChange?: (open: number) => void;
  onClose: () => void;
};

const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function ReportCommentsPanel({ area, id, sectionTitle = "", getSelectedText, onShowPassage, onCountChange, onClose }: Props) {
  const [threads, setThreads] = useState<ReportCommentThread[]>([]);
  const [open, setOpen] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState("");
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  const apply = (result: { open: number; threads: ReportCommentThread[] }) => {
    setThreads(result.threads);
    setOpen(result.open);
    onCountChange?.(result.open);
  };
  useEffect(() => {
    void api.reportComments(area, id).then(apply).catch((reason) => setError(reason instanceof Error ? reason.message : "Comments could not be loaded.")).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, id]);

  const run = async (action: () => Promise<{ open: number; threads: ReportCommentThread[] }>) => {
    setBusy(true);
    setError("");
    try {
      apply(await action());
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The comment could not be saved.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const takeSelection = () => {
    const text = getSelectedText().replace(/\s+/g, " ").trim().slice(0, 1000);
    setQuote(text);
    if (!text) setError("Select the words you want to comment on in the report first, then press “Use selected text”.");
    else setError("");
  };
  const submit = async () => {
    if (!body.trim()) return;
    if (await run(() => api.addReportComment(area, id, { sectionTitle, quote, body: body.trim() }))) { setBody(""); setQuote(""); }
  };
  const sendReply = async (parentId: string) => {
    if (!reply.trim()) return;
    if (await run(() => api.addReportComment(area, id, { sectionTitle, quote: "", body: reply.trim(), parentId }))) { setReply(""); setReplyTo(null); }
  };

  const visible = threads.filter((thread) => showResolved || !thread.resolved_at);
  const resolvedCount = threads.length - open;

  return (
    <aside className="report-comments-panel" aria-label="Review comments">
      <header>
        <div><small>Review comments</small><h3>{open ? `${open} open` : "No open comments"}</h3></div>
        <button type="button" className="report-comments-close" aria-label="Close comments" onClick={onClose}>×</button>
      </header>

      <section className="report-comments-new">
        <p>Select words in the report, then add your comment. Open comments must be resolved before the report is submitted.</p>
        {quote ? (
          <blockquote>“{quote}”<button type="button" aria-label="Remove quoted passage" onClick={() => setQuote("")}>×</button></blockquote>
        ) : (
          <button type="button" className="report-comments-quote" onMouseDown={(event) => event.preventDefault()} onClick={takeSelection}>Use selected text</button>
        )}
        <textarea rows={3} value={body} placeholder="Write a comment" aria-label="New comment" onChange={(event) => setBody(event.target.value)} />
        <button title={whyDisabled(busy || !body.trim(), [busy, "Please wait: saving."], [!body.trim(), "Write a comment first."])} type="button" className="report-comments-primary" disabled={busy || !body.trim()} onClick={() => void submit()}>{busy ? "Saving…" : "Add comment"}</button>
      </section>

      {error && <p className="report-error" role="alert">{error}</p>}
      {loading ? <p className="report-comments-empty">Loading comments…</p> : visible.length === 0 ? (
        <p className="report-comments-empty">{threads.length ? "All comments are resolved." : "No comments yet."}</p>
      ) : (
        <ol className="report-comments-list">
          {visible.map((thread) => (
            <li key={thread.id} className={thread.resolved_at ? "resolved" : "open"}>
              {thread.quote && (
                <button type="button" className="report-comments-passage" title="Show this passage" disabled={!onShowPassage} onClick={() => onShowPassage?.(thread.quote)}>
                  “{thread.quote.length > 160 ? `${thread.quote.slice(0, 160)}…` : thread.quote}”
                </button>
              )}
              <p className="report-comments-body">{thread.body}</p>
              <span className="report-comments-meta">{thread.author_name} · {stamp(thread.created_at)}{thread.section_title ? ` · ${thread.section_title}` : ""}</span>
              {thread.replies.map((item) => (
                <div key={item.id} className="report-comments-reply">
                  <p>{item.body}</p>
                  <span className="report-comments-meta">{item.author_name} · {stamp(item.created_at)}</span>
                </div>
              ))}
              {thread.resolved_at && <span className="report-comments-resolved">Resolved by {thread.resolved_by_name || "a colleague"} · {stamp(thread.resolved_at)}</span>}
              <div className="report-comments-actions">
                {!thread.resolved_at && replyTo !== thread.id && <button type="button" onClick={() => { setReplyTo(thread.id); setReply(""); }}>Reply</button>}
                <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" disabled={busy} onClick={() => void run(() => api.resolveReportComment(area, id, thread.id, !thread.resolved_at))}>
                  {thread.resolved_at ? "Reopen" : "Resolve"}
                </button>
              </div>
              {replyTo === thread.id && (
                <div className="report-comments-reply-box">
                  <textarea rows={2} autoFocus value={reply} placeholder="Write a reply" aria-label="Reply" onChange={(event) => setReply(event.target.value)} />
                  <div><button type="button" onClick={() => setReplyTo(null)}>Cancel</button><button title={whyDisabled(busy || !reply.trim(), [busy, "Please wait: the last action is still finishing."], [!reply.trim(), "Write a reply first."])} type="button" className="report-comments-primary" disabled={busy || !reply.trim()} onClick={() => void sendReply(thread.id)}>Reply</button></div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {resolvedCount > 0 && (
        <button type="button" className="report-comments-toggle" onClick={() => setShowResolved((value) => !value)}>
          {showResolved ? "Hide resolved comments" : `Show ${resolvedCount} resolved`}
        </button>
      )}
    </aside>
  );
}
