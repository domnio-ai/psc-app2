// Meeting minutes on the live editor: the minutes in one A4 document that the meeting's organiser,
// chair and secretary edit together, in the same frame as the reports. Submit sends the version
// the live document holds to the reviewer.
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import TaskSectionWorkspace, { type WorkspaceLiveDocument } from "../assignments/components/TaskSectionWorkspace";
import { useMeetingMinutesDocument } from "../live-document/useAssignmentReportDocument";
import { userColour } from "../live-document/userColour";

type Reviewer = { id: string; name: string; role: string };

type Props = {
  token: string;
  meetingId: string;
  meetingTitle: string;
  chairName?: string;
  reviewerName?: string;
  versionLabel?: string;
  currentUserId: string;
  currentUserName: string;
  reviewers: Reviewer[];
  canSubmit: boolean;
  onClose: () => void;
  /** Submits the minutes to `reviewerId` (POST /api/meetings/:id/minutes/submit). */
  onSubmit: (reviewerId: string) => Promise<void>;
};

export default function LiveMeetingMinutes({
  token,
  meetingId,
  meetingTitle,
  chairName,
  reviewerName,
  versionLabel,
  currentUserId,
  currentUserName,
  reviewers,
  canSubmit,
  onClose,
  onSubmit,
}: Props) {
  const opened = useMeetingMinutesDocument(meetingId, token);
  const view = opened.view;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"info" | "success" | "error">("info");
  const title = `${meetingTitle} — Minutes`;
  const reviewerOptions = useMemo(() => reviewers.filter((reviewer) => reviewer.id !== currentUserId), [reviewers, currentUserId]);

  if (!view) {
    return createPortal(
      <div className="section-workspace-backdrop app2-report-builder" role="dialog" aria-modal="true" aria-label="Meeting minutes">
        <div className="report-loading" role={opened.error ? "alert" : "status"}>
          {opened.error ? opened.error.message : "Opening the minutes…"}
          {opened.error && (
            <>
              {" "}
              <button type="button" onClick={() => void opened.reload()}>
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
  const liveDocument: WorkspaceLiveDocument = {
    documentId: view.id,
    token,
    user: { id: currentUserId, name: currentUserName, colour: userColour(currentUserId) },
    templateId: view.templateId,
    templateStyle: view.templateStyle,
    canManage: editable && canSubmit,
    onDocumentChanged: () => void opened.reload(),
  };

  return (
    <TaskSectionWorkspace
      liveDocument={liveDocument}
      title={title}
      reportTitle={title}
      contextTitle={title}
      reportDocumentMode="blank"
      documentFrameMeta={{
        assignment: meetingTitle,
        preparedBy: chairName,
        reviewer: reviewerName || "Not assigned",
        status: view.locked ? "Submitted for review" : "Draft",
        version: versionLabel,
      }}
      mode={editable ? "edit" : "review"}
      isEditable={editable}
      status={view.locked ? "In Review" : "Draft"}
      value=""
      busy={busy}
      statusMessage={message}
      statusTone={tone}
      reviewerOptions={reviewerOptions}
      canSubmitForReview={canSubmit && editable}
      submissionReady
      readySectionCount={view.sections.length}
      totalSectionCount={view.sections.length}
      sectionCount={view.sections.length}
      closeLabel="Return to the meeting"
      onSubmitForReview={async (reviewerId: string) => {
        setBusy(true);
        setMessage("");
        try {
          await onSubmit(reviewerId);
          await opened.reload();
          setTone("success");
          setMessage("Minutes submitted to the reviewer.");
        } catch (error) {
          if ((error as { cancelled?: boolean })?.cancelled) throw error;
          setTone("error");
          setMessage(error instanceof Error ? error.message : "The minutes could not be submitted.");
          throw error;
        } finally {
          setBusy(false);
        }
      }}
      onChange={() => {}}
      onClose={onClose}
      onSave={async () => true}
    />
  );
}
