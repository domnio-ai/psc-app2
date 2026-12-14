// A memo on the live editor: its body in the same A4 frame as the reports, and beside it a panel with
// the memo's header, its approval chain and the actions the user may take (submit, withdraw,
// approve, return for changes).
import { whyDisabled } from "../../components/whyDisabled";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import TaskSectionWorkspace, { type WorkspaceLiveDocument } from "../assignments/components/TaskSectionWorkspace";
import { useMemoDocument } from "../live-document/useAssignmentReportDocument";
import { userColour } from "../live-document/userColour";
import { confirmAction } from "../../components/ConfirmAction";
import MemoDetailsForm from "./MemoDetailsForm";
import { memoDate } from "./MemoHeading";
import {
  approveMemo,
  fetchMemo,
  returnMemo,
  submitMemo,
  updateMemo,
  withdrawMemo,
  type ApproverOption,
  type Memo,
  downloadMemoPdf,
} from "./memoApi";
import "./memos.css";

type Props = {
  token: string;
  memoId: string;
  currentUserId: string;
  currentUserName: string;
  approverOptions: ApproverOption[];
  onClose: () => void;
  /** Called after every change of the memo, so lists can refresh. */
  onChanged?: () => void;
};

const ACTION_LABELS: Record<string, string> = {
  created: "Created",
  submitted: "Submitted for approval",
  approved: "Approved",
  returned: "Returned for changes",
  withdrawn: "Withdrawn",
  published: "Published to the Repository",
};

const STEP_LABELS = { approved: "Approved", current: "Reviewing now", waiting: "Waiting" } as const;

export default function LiveMemo({ token, memoId, currentUserId, currentUserName, approverOptions, onClose, onChanged }: Props) {
  const opened = useMemoDocument(memoId, token);
  const view = opened.view;
  const [memo, setMemo] = useState<Memo | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"info" | "success" | "error">("info");
  const [note, setNote] = useState("");
  const [editingDetails, setEditingDetails] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);

  const loadMemo = useCallback(async () => {
    try {
      setMemo(await fetchMemo(token, memoId));
    } catch (error) {
      setTone("error");
      setMessage(error instanceof Error ? error.message : "The memo could not be loaded.");
    }
  }, [token, memoId]);

  useEffect(() => {
    void loadMemo();
  }, [loadMemo]);

  const act = async (run: () => Promise<Memo>, success: string) => {
    setBusy(true);
    setMessage("");
    try {
      const next = await run();
      setMemo(next);
      setNote("");
      setEditingDetails(false);
      await opened.reload();
      setTone("success");
      setMessage(success);
      onChanged?.();
    } catch (error) {
      setTone("error");
      setMessage(error instanceof Error ? error.message : "The memo could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  if (!view || !memo) {
    const failure = opened.error?.message || (tone === "error" ? message : "");
    return createPortal(
      <div className="section-workspace-backdrop app2-report-builder" role="dialog" aria-modal="true" aria-label="Memo">
        <div className="report-loading" role={failure ? "alert" : "status"}>
          {failure || "Opening the memo…"}
          {failure && (
            <>
              {" "}
              <button type="button" onClick={() => void Promise.all([opened.reload(), loadMemo()])}>
                Try again
              </button>{" "}
              <button type="button" onClick={onClose}>
                Close
              </button>
            </>
          )}
        </div>
      </div>,
      globalThis.document.body,
    );
  }

  const editable = view.access === "edit" && !view.locked;
  const through = memo.approvers.map((approver) => `${approver.name} (${approver.role})`).join("; ");
  const submitForApproval = async () => {
    const first = memo.approvers[0]?.name || "the first approver";
    if (!(await confirmAction({
      title: memo.status === "Returned" ? "Resubmit this memo for approval?" : "Submit this memo for approval?",
      message: `“${memo.subject || "This memo"}” goes to ${first}, then to each approver in order.`,
      consequences: [
        "The memo locks: nobody can edit it while it is with the approvers.",
        "It opens again if an approver returns it for changes.",
        "You can withdraw it yourself while it is waiting for approval.",
      ],
      acknowledge: "I understand the memo locks once submitted.",
      confirmLabel: "Submit for approval",
    }))) return;
    await act(() => submitMemo(token, memo.id), "Memo submitted to the first approver.");
  };
  const liveDocument: WorkspaceLiveDocument = {
    documentId: view.id,
    token,
    user: { id: currentUserId, name: currentUserName, colour: userColour(currentUserId) },
    templateId: view.templateId,
    templateStyle: view.templateStyle,
    canManage: false,
    onDocumentChanged: () => void opened.reload(),
  };
  const title = `Memo: ${memo.subject}`;
  const workspaceStatus = memo.status === "Approved" ? "Final" : memo.status === "In Review" ? "In Review" : "Draft";

  const panel = (
    <aside className={`memo-panel${panelOpen ? "" : " collapsed"}`} aria-label="Memo details and approval">
      <header>
        <div>
          <small>{memo.reference}</small>
          <b>{memo.subject}</b>
        </div>
        <span className={`memo-status memo-status-${memo.status.toLowerCase().replace(/\s+/g, "-")}`}>{memo.status}</span>
        <button type="button" className="memo-panel-toggle" aria-expanded={panelOpen} onClick={() => setPanelOpen((open) => !open)}>
          {panelOpen ? "Hide" : "Memo"}
        </button>
      </header>
      {panelOpen && (
        <div className="memo-panel-body">
          {message && (
            <p className={`memo-message ${tone}`} role={tone === "error" ? "alert" : "status"}>
              {message}
            </p>
          )}
          {editingDetails ? (
            <MemoDetailsForm
              value={{ subject: memo.subject, to: memo.to, cc: memo.cc, classification: memo.classification, approverIds: memo.approvers.map((item) => item.id) }}
              options={approverOptions}
              busy={busy}
              submitLabel="Save details"
              onCancel={() => setEditingDetails(false)}
              onSubmit={(input) => act(() => updateMemo(token, memo.id, input), "Memo details saved.")}
            />
          ) : (
            <dl className="memo-header-fields">
              <dt>To</dt>
              <dd>{memo.to || "Not set"}</dd>
              <dt>Through</dt>
              <dd>{through || "No approvers yet"}</dd>
              <dt>From</dt>
              <dd>{memo.author ? `${memo.author.name} (${memo.author.role})` : ""}</dd>
              {memo.cc && (
                <>
                  <dt>Cc</dt>
                  <dd>{memo.cc}</dd>
                </>
              )}
              <dt>Classification</dt>
              <dd>{memo.classification.charAt(0) + memo.classification.slice(1).toLowerCase()}</dd>
            </dl>
          )}
          {/* The memo in the standard PSC internal-memo layout, at any stage. */}
          <button
            type="button"
            className="secondary memo-download"
            disabled={busy}
            title={whyDisabled(busy, [busy, "Please wait: the memo is being saved."])}
            onClick={() => {
              setMessage("");
              void downloadMemoPdf(token, memo.id, memo.reference).catch((error) => {
                setTone("error");
                setMessage(error instanceof Error ? error.message : "The PDF could not be made.");
              });
            }}
          >
            Download PDF
          </button>
          {memo.permissions.edit && !editingDetails && (
            <button type="button" className="secondary" onClick={() => setEditingDetails(true)} disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the memo is being saved."])}>
              Edit details and approvers
            </button>
          )}

          <section className="memo-chain" aria-label="Approval chain">
            <h3>Approval chain</h3>
            <ol>
              {memo.approvers.map((approver) => (
                <li key={approver.id} className={`memo-step ${approver.state}`}>
                  <span>
                    {approver.position}. {approver.name}
                    <small>{approver.role}</small>
                  </span>
                  <em>{STEP_LABELS[approver.state]}</em>
                </li>
              ))}
            </ol>
          </section>

          {memo.permissions.submit && (
            <button type="button" disabled={busy || editingDetails} title={whyDisabled(busy || editingDetails, [busy, "Please wait: the memo is being saved."], [editingDetails, "Save or cancel the memo details first."])} onClick={() => void submitForApproval()}>
              {memo.status === "Returned" ? "Resubmit for approval" : "Submit for approval"}
            </button>
          )}
          {memo.permissions.withdraw && (
            <button type="button" className="secondary" disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the memo is being saved."])} onClick={() => void act(() => withdrawMemo(token, memo.id), "Memo withdrawn: you can edit it again.")}>
              Withdraw from approval
            </button>
          )}
          {memo.permissions.decide && (
            <div className="memo-decision">
              <label>
                <span>Note to the author (needed to return the memo)</span>
                <textarea value={note} maxLength={2000} rows={3} onChange={(event) => setNote(event.target.value)} />
              </label>
              <div>
                <button type="button" disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the memo is being saved."])} onClick={() => void act(() => approveMemo(token, memo.id, note), "You approved the memo.")}>
                  Approve
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || note.trim().length < 3}
                  title={whyDisabled(busy || note.trim().length < 3, [busy, "Please wait: the memo is being saved."], [note.trim().length < 3, "Write a note saying what needs to change."])}
                  onClick={() => void act(() => returnMemo(token, memo.id, note), "Memo returned to the author.")}
                >
                  Return for changes
                </button>
              </div>
            </div>
          )}
          {memo.status === "Approved" && (
            <p className="memo-published">
              Approved{memo.approvedAt ? ` on ${new Date(memo.approvedAt).toLocaleDateString("en-GB")}` : ""} and published to the Document Repository.
            </p>
          )}

          <details className="memo-history">
            <summary>History ({memo.history.length})</summary>
            <ol>
              {memo.history.map((item) => (
                <li key={item.id}>
                  <b>{ACTION_LABELS[item.action] ?? item.action}</b> by {item.actorName}
                  <small>{new Date(item.createdAt).toLocaleString("en-GB")}</small>
                  {item.note && <q>{item.note}</q>}
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
    </aside>
  );

  return (
    <>
      <TaskSectionWorkspace
        liveDocument={liveDocument}
        title={title}
        reportTitle={title}
        contextTitle={title}
        reportDocumentMode="blank"
        memoHeading={{
          from: memo.author ? [memo.author.role, memo.author.division].filter(Boolean).join(", ") || memo.author.name : "",
          to: memo.to,
          through: memo.approvers.map((approver) => [approver.name, approver.role].filter(Boolean).join(", ")).join("; "),
          date: memoDate(memo.approvedAt ?? memo.submittedAt ?? null),
          subject: memo.subject,
          reference: memo.reference,
          classification: memo.classification,
        }}
        documentFrameMeta={{
          reference: memo.reference,
          assignment: memo.to ? `To: ${memo.to}` : undefined,
          preparedBy: memo.author?.name,
          reviewer: through || "No approvers yet",
          status: memo.status,
          classification: memo.classification,
        }}
        mode={editable ? "edit" : "review"}
        isEditable={editable}
        status={workspaceStatus}
        value=""
        busy={busy}
        canSubmitForReview={false}
        submissionReady={false}
        readySectionCount={view.sections.length}
        totalSectionCount={view.sections.length}
        sectionCount={view.sections.length}
        closeLabel="Back to Memos"
        onChange={() => {}}
        onClose={onClose}
        onSave={async () => true}
      />
      {createPortal(panel, globalThis.document.body)}
    </>
  );
}
