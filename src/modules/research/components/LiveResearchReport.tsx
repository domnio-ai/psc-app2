// A research report on the live editor: the whole report in one A4 document that the research
// team edits together. Submit records the version from what the live document holds.
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { DocumentTemplate } from "../../../api";
import TaskSectionWorkspace, { type WorkspaceLiveDocument } from "../../assignments/components/TaskSectionWorkspace";
import { useResearchReportDocument } from "../../live-document/useAssignmentReportDocument";
import { userColour } from "../../live-document/userColour";

type Reviewer = { id: string; name: string; role: string };

type Props = {
  token: string;
  projectId: string;
  projectTitle: string;
  leadName?: string;
  currentUserId: string;
  currentUserName: string;
  templates: DocumentTemplate[];
  reviewers: Reviewer[];
  canSubmit: boolean;
  onClose: () => void;
  /** Submits the report to `reviewerId` (POST /api/research/:id/report/submit). */
  onSubmit: (reviewerId: string) => Promise<void>;
};

export default function LiveResearchReport({
  token,
  projectId,
  projectTitle,
  leadName,
  currentUserId,
  currentUserName,
  templates,
  reviewers,
  canSubmit,
  onClose,
  onSubmit,
}: Props) {
  const opened = useResearchReportDocument(projectId, token);
  const view = opened.view;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"info" | "success" | "error">("info");
  const reportTitle = `${projectTitle} — Research Report`;
  const reviewerOptions = useMemo(() => reviewers.filter((reviewer) => reviewer.id !== currentUserId), [reviewers, currentUserId]);
  const templateOptions = useMemo(
    () =>
      templates
        .filter((item) => item.context === "Research" && item.active !== false)
        .map((item) => ({ id: item.id, name: item.name, description: item.description, sections: item.sections })),
    [templates],
  );

  if (!view) {
    return createPortal(
      <div className="section-workspace-backdrop app2-report-builder" role="dialog" aria-modal="true" aria-label="Research Report">
        <div className="report-loading" role={opened.error ? "alert" : "status"}>
          {opened.error ? opened.error.message : "Opening the Research Report…"}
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
      workspaceVariant="research-report"
      versionCompare={{ area: "research", id: projectId }}
      title={reportTitle}
      reportTitle={reportTitle}
      contextTitle={reportTitle}
      reportDocumentMode="blank"
      documentFrameMeta={{ assignment: projectTitle, preparedBy: leadName, status: view.locked ? "Submitted for review" : "Draft" }}
      mode={editable ? "edit" : "review"}
      isEditable={editable}
      status={view.locked ? "In Review" : "Draft"}
      value=""
      busy={busy}
      statusMessage={message}
      statusTone={tone}
      templateOptions={templateOptions}
      currentTemplateId={view.templateId || undefined}
      reviewerOptions={reviewerOptions}
      canSubmitForReview={canSubmit && editable}
      submissionReady
      readySectionCount={view.sections.length}
      totalSectionCount={view.sections.length}
      sectionCount={view.sections.length}
      closeLabel="Return to Research"
      onSubmitForReview={async (reviewerId: string) => {
        setBusy(true);
        setMessage("");
        try {
          await onSubmit(reviewerId);
          await opened.reload();
          setTone("success");
          setMessage("Report submitted to the assigned reviewer.");
        } catch (error) {
          if ((error as { cancelled?: boolean })?.cancelled) throw error;
          setTone("error");
          setMessage(error instanceof Error ? error.message : "The report could not be submitted.");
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
