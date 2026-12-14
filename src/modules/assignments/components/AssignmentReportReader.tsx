import { whyDisabled } from "../../../components/whyDisabled";
import ReportVersionCompare from "../../report-editor/ReportVersionCompare";
import ReportCommentsPanel from "../../report-editor/ReportCommentsPanel";
import { FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type GeneratedDocument, type GeneratedDocumentControl } from "../../../api";
import { PreparedByTable } from "../../live-document/DocumentControl";
import { fetchAssignmentReportContributors, type DocumentContributor } from "../../live-document/liveDocumentApi";
import "./assignment-report-workspace.css";
import "./assignment-report-reader-outline.css";
import { showActionToast } from "../../../components/actionToast";

type Props = {
  token: string;
  document: GeneratedDocument;
  assignmentTitle?: string;
  onClose: () => void;
  onReviewComplete?: () => Promise<void>;
};

const normalize = (value: string) =>
  String(value || "")
    .replaceAll("\u00c3\u00a2\u00e2\u201a\u00ac\u201d", "—")
    .replaceAll("\u00c3\u00a2\u00e2\u201a\u00ac\u00c2\u009d", "”")
    .replaceAll("\u00c3\u201a\u00c2\u00b7", "·")
    .replaceAll("\u00c2\u00b7", "·");

/** A section is unwritten when it has no text, image or table. */
const isUnwritten = (html: string) => {
  if (/<(img|table|figure|iframe)\b/i.test(html)) return false;
  return !html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").trim();
};

export default function AssignmentReportReader({ token, document, assignmentTitle, onClose, onReviewComplete }: Props) {
  const [compareOpen, setCompareOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [docxHtml, setDocxHtml] = useState("");
  const [loading, setLoading] = useState(Boolean(document.external_import));
  const [error, setError] = useState("");
  const [reviewHistory, setReviewHistory] = useState<GeneratedDocumentControl["reviews"]>([]);
  const [comments, setComments] = useState<GeneratedDocumentControl["comments"]>([]);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewNotice, setReviewNotice] = useState("");
  const [contributors, setContributors] = useState<DocumentContributor[] | null>(null);
  const [activeSectionId, setActiveSectionId] = useState(document.sections[0]?.id ?? "");
  const [readProgress, setReadProgress] = useState(0);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const spyFrame = useRef(0);

  useEffect(() => {
    let active = true;
    if (document.external_import) return;
    void fetchAssignmentReportContributors(document.id, token)
      .then((body) => { if (active) setContributors(body.contributors); })
      .catch(() => { if (active) setContributors([]); });
    return () => { active = false; };
  }, [document.id, document.external_import, token]);

  // Reading position: which section is at the top of the page, and how far through the report.
  const followReading = () => {
    cancelAnimationFrame(spyFrame.current);
    spyFrame.current = requestAnimationFrame(() => {
      const scroller = readerScrollRef.current;
      if (!scroller) return;
      const max = scroller.scrollHeight - scroller.clientHeight;
      setReadProgress(max > 0 ? Math.min(100, Math.round((scroller.scrollTop / max) * 100)) : 100);
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.3;
      let current = document.sections[0]?.id ?? "";
      for (const section of document.sections) {
        const node = window.document.getElementById(`reader-section-${section.id}`);
        if (node && node.getBoundingClientRect().top <= line) current = section.id;
      }
      setActiveSectionId(current);
    });
  };
  useEffect(() => () => cancelAnimationFrame(spyFrame.current), []);

  const goToSection = (sectionId: string) => {
    const scroller = readerScrollRef.current;
    const target = window.document.getElementById(`reader-section-${sectionId}`);
    if (!scroller || !target) return;
    const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 16;
    scroller.scrollTo({ top, behavior: "smooth" });
    setActiveSectionId(sectionId);
  };
  const hasReviewPanel = (document.can_review_report || document.can_finalize_report || ["Submitted", "Under Review", "Changes Requested", "Rejected", "Final", "Approved"].includes(document.status));
  const hasContents = !document.external_import && document.sections.length > 0;
  const writtenCount = document.sections.filter((section) => !isUnwritten(section.content || "")).length;

  useEffect(() => {
    let active = true;
    void api.generatedDocumentControl(token, document.id)
      .then((control) => {
        if (active) {
          setReviewHistory(control.reviews);
          setComments(control.comments);
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Review history could not be loaded.");
      });
    return () => { active = false; };
  }, [document.id, token]);

  const saveReviewerComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = reviewComment.trim();
    if (!body) return;
    setReviewBusy(true);
    setError("");
    try {
      await api.addGeneratedDocumentComment(token, document.id, null, body);
      const control = await api.generatedDocumentControl(token, document.id);
      setComments(control.comments);
      setReviewComment("");
      setReviewNotice("Comment added to the report review record.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review comment could not be saved.");
    } finally {
      setReviewBusy(false);
    }
  };

  const recordDecision = async (decision: "Under Review" | "Changes Requested" | "Rejected" | "Approved") => {
    const note = reviewComment.trim();
    if (["Changes Requested", "Rejected"].includes(decision) && !note) {
      setError(decision === "Rejected" ? "Add a reason before rejecting this report." : "Describe the changes required.");
      return;
    }
    setReviewBusy(true);
    setError("");
    setReviewNotice("");
    try {
      const outcome = await api.reviewAssignmentReport(token, document.id, decision, note);
      const control = await api.generatedDocumentControl(token, document.id);
      setReviewHistory(control.reviews);
      setComments(control.comments);
      setReviewComment("");
      if (decision === "Approved") {
        setReviewNotice(outcome.publication
          ? `Approved and published to the Document Repository as “${outcome.publication.repository_document_title || "Final Assignment Report"}”.`
          : `Approval was recorded, but automatic publication could not complete: ${outcome.publicationError || "Contact a manager to resolve the publication blocker."}`);
      } else {
        setReviewNotice(decision === "Under Review" ? "Review started. Next action: complete the review, add comments if needed, then approve, request changes, or reject." : decision === "Rejected" ? "Report rejected. Next action: the report author should revise the report and submit a new version for review." : "Changes requested. Next action: the report author should address the comments, save the revision, and resubmit it for review.");
      }
      if (decision !== "Under Review") {
        // A final decision ends the reviewer's work on this version: confirm it on the page
        // they return to and close the reader.
        const done = decision === "Approved"
          ? outcome.publication
            ? `Report approved and published to the Document Repository as "${outcome.publication.repository_document_title || "Final Assignment Report"}".`
            : `Report approved. Automatic publication could not complete: ${outcome.publicationError || "contact a manager to resolve it."}`
          : decision === "Rejected"
            ? "Report rejected. The author has been notified and can revise it and submit a new version."
            : "Changes requested. The author has been notified and will revise and resubmit the report.";
        showActionToast(done, decision === "Approved" && !outcome.publication ? "info" : "success");
        await onReviewComplete?.().catch(() => undefined);
        onClose();
        return;
      }
      await onReviewComplete?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review decision could not be saved.");
    } finally {
      setReviewBusy(false);
    }
  };

  const nextStep = document.can_review_report
    ? document.status === "Submitted"
      ? "Read the report, add a note if needed, then choose a review decision."
      : "Finish your review and record the appropriate decision."
    : document.status === "Approved"
      ? "The report is approved. Final publication is handled as part of approval."
      : document.status === "Changes Requested"
        ? "The author should address the review notes, save the revision, and submit it again."
        : document.status === "Rejected"
          ? "The author can revise this report and submit a new version for review."
          : document.status === "Final"
            ? "Published to the Document Repository. The assignment is complete."
            : `Waiting for ${document.reviewer_name || "the assigned reviewer"} to complete review.`;

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    const load = async () => {
      if (!document.external_import) {
        setLoading(false);
        return;
      }
      try {
        if (document.external_import.mime_type === "application/pdf") {
          const file = await api.fetchImportedAssignmentReportFile(token, document.id);
          objectUrl = URL.createObjectURL(file.blob);
          if (active) setPdfUrl(objectUrl);
        } else {
          const reader = await api.readImportedAssignmentReport(token, document.id);
          if (active) setDocxHtml(reader.html);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "The imported report could not be opened.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [document.id, document.external_import?.id, token]);

  return createPortal((
    <div className="assignment-report-reader-backdrop">
      {compareOpen && <ReportVersionCompare area="assignment" id={document.id} onClose={() => setCompareOpen(false)} />}
      {commentsOpen && (
        <ReportCommentsPanel
          area="assignment"
          id={document.id}
          getSelectedText={() => {
            const selection = window.getSelection();
            const reader = window.document.querySelector(".assignment-report-internal-reader");
            return selection && reader && reader.contains(selection.anchorNode) ? String(selection) : "";
          }}
          onShowPassage={(quote) => {
            // Find the passage in the read-only copy and scroll to it.
            const reader = window.document.querySelector(".assignment-report-internal-reader");
            if (!reader) return;
            const walker = window.document.createTreeWalker(reader, NodeFilter.SHOW_TEXT);
            const needle = quote.slice(0, 60).toLocaleLowerCase();
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const at = (node.textContent || "").toLocaleLowerCase().indexOf(needle);
              if (at < 0) continue;
              const range = window.document.createRange();
              range.setStart(node, at);
              range.setEnd(node, Math.min((node.textContent || "").length, at + needle.length));
              window.getSelection()?.removeAllRanges();
              window.getSelection()?.addRange(range);
              node.parentElement?.scrollIntoView({ behavior: "smooth", block: "center" });
              return;
            }
          }}
          onClose={() => setCommentsOpen(false)}
        />
      )}
      <section className="assignment-report-reader" aria-label="Assignment Report reader">
        <header>
          <div>
            <small>READ-ONLY REVIEW COPY</small>
            <h2>{normalize(document.title)}</h2>
            <p>{assignmentTitle || document.reference} · Version {document.version} · {document.status}</p>
          </div>
          <div className="assignment-report-reader-tools">
            {!document.external_import && (
              <button
                type="button"
                onClick={() => {
                  // Print only the document, not the screen around it.
                  const root = window.document.documentElement;
                  root.classList.add("printing-report-reader");
                  const done = () => {
                    root.classList.remove("printing-report-reader");
                    window.removeEventListener("afterprint", done);
                  };
                  window.addEventListener("afterprint", done);
                  window.print();
                }}
              >
                Print
              </button>
            )}
            {document.context === "Assignment" && <button type="button" onClick={() => setCompareOpen(true)}>Compare versions</button>}
            {document.context === "Assignment" && <button type="button" aria-pressed={commentsOpen} onMouseDown={(event) => event.preventDefault()} onClick={() => setCommentsOpen((value) => !value)}>Comments</button>}
            <button type="button" onClick={onClose}>Close Reader</button>
          </div>
        </header>

        {(error || reviewNotice) && <div className={`assignment-report-reader-feedback ${error ? "error" : "success"}`} role="status">{error || reviewNotice}</div>}
        {loading && <div className="assignment-report-reader-loading">Opening review copy…</div>}

        <div className={`assignment-report-reader-workspace${hasContents ? " has-contents" : ""}${hasReviewPanel ? " has-review" : " no-review"}`}>
        {!loading && document.external_import?.mime_type === "application/pdf" && pdfUrl && (
          <div className="assignment-report-reader-content"><iframe className="assignment-report-pdf-reader" src={pdfUrl} title={document.external_import.original_name} /></div>
        )}

        {!loading && document.external_import && document.external_import.mime_type !== "application/pdf" && (
          <div className="assignment-report-reader-content"><main className="assignment-report-docx-reader" dangerouslySetInnerHTML={{ __html: docxHtml }} /></div>
        )}

        {!loading && !document.external_import && (
          <>
          {hasContents && !loading && (
            <nav className="reader-contents" aria-label="Report contents">
              <div className="reader-contents-head">
                <strong>Contents</strong>
                <span>{readProgress}% read</span>
              </div>
              <div className="reader-contents-progress" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={readProgress}>
                <span style={{ width: `${readProgress}%` }} />
              </div>
              <ol>
                {document.sections.map((section, index) => {
                  const unwritten = isUnwritten(section.content || "");
                  return (
                    <li key={section.id}>
                      <button
                        type="button"
                        className={section.id === activeSectionId ? "active" : undefined}
                        aria-current={section.id === activeSectionId ? "location" : undefined}
                        onClick={() => goToSection(section.id)}
                      >
                        <span className="reader-contents-number">{index + 1}</span>
                        <span className="reader-contents-title">{normalize(section.title)}</span>
                        {unwritten && <span className="reader-contents-empty">not written</span>}
                      </button>
                    </li>
                  );
                })}
              </ol>
              <p className="reader-contents-foot">{writtenCount} of {document.sections.length} sections written</p>
            </nav>
          )}
          <div className="assignment-report-reader-content" ref={readerScrollRef} onScroll={followReading}><main className="assignment-report-internal-reader">
            <section className="assignment-report-cover" aria-label="Assignment report cover and document control">
              <div className="assignment-report-cover-brand">
                <div className="assignment-report-psc-brand">
                  <img src="/psc-logo.png" alt="Public Service Commission logo" />
                  <span>PUBLIC SERVICE COMMISSION<small>RESEARCH DEPARTMENT</small></span>
                </div>
                <span className="assignment-report-cover-classification">{document.classification || "Official"}</span>
              </div>
              <p className="assignment-report-cover-kicker">CONTROLLED ASSIGNMENT REPORT</p>
              <h1>{normalize(document.title)}</h1>
              <p className="assignment-report-cover-assignment">{assignmentTitle || document.title}</p>
              <section className="assignment-report-document-control" aria-label="Document control">
                <div className="assignment-report-document-control-heading">
                  <strong>DOCUMENT CONTROL</strong>
                  <span>Controlled copy · Version {document.version}</span>
                </div>
                <dl>
                  <div><dt>Report reference</dt><dd>{document.reference || "Not recorded"}</dd></div>
                  <div><dt>Assignment</dt><dd>{assignmentTitle || document.title}</dd></div>
                  <div><dt>Prepared by</dt><dd>{contributors?.length ? contributors.map((person) => person.name).join(", ") : document.created_by_name || "Not recorded"}</dd></div>
                  <div><dt>Reviewer</dt><dd>{document.reviewer_name || "Not assigned"}</dd></div>
                  <div><dt>Version</dt><dd>v{document.version}</dd></div>
                  <div><dt>Status</dt><dd>{document.status}</dd></div>
                  <div><dt>Classification</dt><dd>{document.classification || "Official"}</dd></div>
                  <div><dt>Last updated</dt><dd>{new Date(document.updated_at).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</dd></div>
                </dl>
                {!!contributors?.length && (
                  <div className="reader-prepared-by">
                    <strong>Prepared by: contributors and their contributions</strong>
                    <PreparedByTable contributors={contributors} />
                  </div>
                )}
              </section>
              <footer>Public Service Commission · REDESY controlled publication</footer>
            </section>
            {document.sections.map((section) => (
              <section key={section.id} id={`reader-section-${section.id}`}>
                <h2>{section.title}</h2>
                {isUnwritten(section.content || "")
                  ? <p className="reader-unwritten">This section has not been written yet.</p>
                  : <div dangerouslySetInnerHTML={{ __html: normalize(section.content || "") }} />}
              </section>
            ))}
          </main></div>
          </>
        )}
        {hasReviewPanel && (
          <aside className="assignment-report-review-panel" aria-label="Reviewer actions">
            <div className="assignment-report-review-main">
              <div className="assignment-report-review-heading">
                <div><small>REPORT WORKFLOW</small><h3>{document.can_review_report ? "Review this report" : "Next action"}</h3></div>
                <span>{document.status}</span>
              </div>
              <div className="assignment-report-next-step"><span>NEXT STEP</span><p>{nextStep}</p></div>
              {document.can_review_report && <>
                <label className="assignment-report-comment-label" htmlFor="assignment-review-comment">Reviewer note <span>Required for changes or rejection</span></label>
                <textarea id="assignment-review-comment" value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} maxLength={4000} placeholder="Add a clear, actionable note for the report author." aria-label="Reviewer comments" />
                <div className="assignment-report-review-actions">
                  {document.status === "Submitted" && <button title={whyDisabled(reviewBusy, [reviewBusy, "Please wait: the last action is still finishing."])} type="button" disabled={reviewBusy} onClick={() => void recordDecision("Under Review")}>Start review</button>}
                  <button title={whyDisabled(reviewBusy, [reviewBusy, "Please wait: the last action is still finishing."])} type="button" disabled={reviewBusy} onClick={() => void recordDecision("Changes Requested")}>Request changes</button>
                  <button title={whyDisabled(reviewBusy, [reviewBusy, "Please wait: the last action is still finishing."])} type="button" className="reject" disabled={reviewBusy} onClick={() => void recordDecision("Rejected")}>Reject</button>
                  <button title={whyDisabled(reviewBusy, [reviewBusy, "Please wait: the last action is still finishing."])} type="button" className="approve" disabled={reviewBusy} onClick={() => void recordDecision("Approved")}>Approve</button>
                </div>
              </>}
              {document.can_finalize_report && <p>Final publication is being completed automatically as part of approval.</p>}
              {!document.can_review_report && document.status === "Submitted" && <p>Next action: {document.reviewer_name || "the assigned reviewer"} must review this submitted report and record a decision.</p>}
              {!document.can_review_report && document.status === "Under Review" && <p>Next action: {document.reviewer_name || "the assigned reviewer"} must complete the review and approve, request changes, or reject the report.</p>}
              {document.status === "Approved" && !document.can_finalize_report && <p>Approval is recorded. Final publication runs automatically with the reviewer’s decision.</p>}
              {document.status === "Changes Requested" && <p>Next action: the report author should address the reviewer comments, update the report, and resubmit it.</p>}
              {document.status === "Rejected" && <p>Next action: the report author should revise this report and submit a new version. The rejection and reason remain in review history.</p>}
              {document.status === "Final" && <p>The approved report has been published to the Document Repository. The assignment is complete.</p>}
            </div>
            <div className="assignment-report-review-history">
              <div className="assignment-report-history-heading">
                <span><strong>Review record</strong><small>{reviewHistory.length + comments.length} entries</small></span>
                {document.can_review_report && <form onSubmit={(event) => void saveReviewerComment(event)}>
                  <button title={whyDisabled(reviewBusy || !reviewComment.trim(), [reviewBusy, "Please wait: the last action is still finishing."], [!reviewComment.trim(), "Write a note first."])} type="submit" disabled={reviewBusy || !reviewComment.trim()}>Add note</button>
                </form>}
              </div>
              <details>
                <summary>Review history and comments ({reviewHistory.length + comments.length})</summary>
                <div className="assignment-report-review-list">
                  {[...reviewHistory.map((item) => ({ id: item.id, kind: item.decision, body: item.comments, author: item.reviewer_name, at: item.created_at })), ...comments.map((item) => ({ id: item.id, kind: "Comment", body: item.body, author: item.author_name, at: item.created_at }))]
                    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                    .map((item) => <article key={`${item.kind}-${item.id}`}><strong>{item.kind}</strong><span>{item.author} · {new Date(item.at).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</span>{item.body && <p>{item.body}</p>}</article>)}
                  {!reviewHistory.length && !comments.length && <p>No review notes or comments yet.</p>}
                </div>
              </details>
            </div>
          </aside>
        )}
        </div>
      </section>
    </div>
  ), globalThis.document.body);
}
