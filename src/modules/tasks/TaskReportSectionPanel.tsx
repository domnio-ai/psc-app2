import { createPortal } from "react-dom";
import TaskSectionWorkspace, { type ReportPerson, type WorkspaceLiveDocument } from "../assignments/components/TaskSectionWorkspace";
import { userColour } from "../live-document/userColour";
import { useTaskReportDocument } from "../live-document/useTaskReportDocument";

type ReviewerOption = {
  id: string;
  name: string;
  role: string;
};

type OutlineSection = {
  id: string;
  title: string;
  status?: string;
};

type TemplateOption = {
  id: string;
  name: string;
  description?: string;
  sections?: { key: string; title: string }[];
};

type Props = {
  /** Task whose submitted report versions can be compared. */
  taskId?: string;
  /**
   * The task report as a live collaborative document (Task 10). With these the report is edited
   * in the live editor: no drafts to save, every change syncs and is stored as it is typed.
   */
  live?: {
    assignmentId: string;
    token: string;
    user: { id: string; name: string };
    /** Saves the reviewer choice (the only thing the workspace still saves itself). */
    onSelectReviewer: (reviewerId: string) => Promise<boolean>;
  };
  previewOpen?: boolean;
  /** The people on the report (owner, their manager, the reviewer), shown with who is online. */
  people?: ReportPerson[];
  sectionKey: string;
  currentReviewerId?: string | null;
  sectionTitle: string;
  reportTitle: string;
  contextTitle: string;
  reportDocumentMode?: "blank" | "structured";
  documentFrameMeta?: {
    reference?: string;
    assignment?: string;
    preparedBy?: string;
    status?: string;
    savedAt?: string;
  };
  value: string;
  busy: boolean;
  statusMessage?: string;
  statusTone?: "info" | "success" | "error";
  reviewerOptions: ReviewerOption[];
  reviewerOptionsError?: string;
  reviewerOptionsLoading?: boolean;
  onRetryReviewerOptions?: () => void;
  readySectionCount: number;
  totalSectionCount: number;
  submissionReady: boolean;
  sectionNumber: number;
  outlineSections: OutlineSection[];
  templateOptions: TemplateOption[];
  canGoPrevious: boolean;
  canGoNext: boolean;
  onChange: (value: string) => void;
  onImmediateChange?: (value: string) => void;
  onSave: (
    latestValue?: string,
    reviewerId?: string,
    options?: { autoSave?: boolean },
  ) => void | boolean | Promise<void | boolean>;
  onSelectSection: (key: string) => void;
  onPrevious: () => void;
  onNext: () => void;
  onPreviewReport: (latestValue?: string) => void | Promise<void>;
  onProceedForReview: (latestValue?: string) => void | Promise<void>;
  onSubmitForReview: (reviewerId: string, latestValue?: string) => void | Promise<void>;
  onClose: () => void;
  onOpenFinalDocument: () => void | Promise<void>;
};

export default function TaskReportSectionPanel({
  previewOpen = false,
  sectionKey,
  currentReviewerId,
  sectionTitle,
  reportTitle,
  contextTitle,
  reportDocumentMode,
  documentFrameMeta,
  value,
  busy,
  statusMessage,
  statusTone,
  reviewerOptions,
  reviewerOptionsError,
  reviewerOptionsLoading,
  onRetryReviewerOptions,
  readySectionCount,
  totalSectionCount,
  submissionReady,
  sectionNumber,
  outlineSections,
  templateOptions,
  canGoPrevious,
  canGoNext,
  onChange,
  onImmediateChange,
  onSave,
  onSelectSection,
  onPrevious,
  onNext,
  onPreviewReport,
  onProceedForReview,
  onSubmitForReview,
  onClose,
  onOpenFinalDocument,
  taskId,
  live,
  people,
}: Props) {
  const report = useTaskReportDocument(live?.assignmentId, live ? taskId : undefined, live?.token ?? "");
  const view = report.view;
  const liveDocument: WorkspaceLiveDocument | undefined =
    live && view
      ? {
          documentId: view.id,
          token: live.token,
          user: { id: live.user.id, name: live.user.name, colour: userColour(live.user.id) },
          templateId: view.templateId,
          templateStyle: view.templateStyle,
          canManage: view.access === "edit" && !view.locked,
          onDocumentChanged: () => void report.reload(),
        }
      : undefined;

  if (live && !view) {
    return createPortal(
      <div className="section-workspace-backdrop app2-report-builder" role="dialog" aria-modal="true" aria-label="Task Report">
        <div className="report-loading" role={report.error ? "alert" : "status"}>
          {report.error ? report.error.message : "Opening the Task Report…"}
          {report.error && (
            <>
              {" "}
              <button type="button" onClick={() => void report.reload()}>
                Try again
              </button>{" "}
              <button type="button" onClick={onClose}>
                Return to Task
              </button>
            </>
          )}
        </div>
      </div>,
      globalThis.document.body,
    );
  }

  return (
      <TaskSectionWorkspace
      liveDocument={liveDocument}
      people={people}
      suspended={previewOpen}
      title={sectionTitle}
      reportTitle={reportTitle}
      contextTitle={contextTitle}
      reportDocumentMode={reportDocumentMode}
      documentFrameMeta={documentFrameMeta}
      mode="edit"
      isEditable
      status="Draft"
      value={value}
      busy={busy}
      statusMessage={statusMessage}
      statusTone={statusTone}
      reviewerOptionsError={reviewerOptionsError}
      reviewerOptionsLoading={reviewerOptionsLoading}
      onRetryReviewerOptions={onRetryReviewerOptions}
      closeLabel="Return to Task"
      workspaceVariant="task-report"
      versionCompare={taskId ? { area: "task", id: taskId } : undefined}
      reviewerOptions={reviewerOptions}
      reviewerLocked
      submissionNoteEnabled={false}
      canSubmitForReview={Boolean(reviewerOptions.length)}
      readySectionCount={readySectionCount}
      totalSectionCount={totalSectionCount}
      submissionReady={submissionReady}
      sectionNumber={sectionNumber}
      sectionCount={totalSectionCount}
      currentSectionId={sectionKey}
      currentReviewerId={currentReviewerId || undefined}
      outlineSections={outlineSections}
      templateOptions={templateOptions}
      onChange={onChange}
      onImmediateChange={onImmediateChange}
      onSave={
        live
          ? async (_latestValue, reviewerId) => (reviewerId ? live.onSelectReviewer(reviewerId) : true)
          : onSave
      }
      onSelectSection={onSelectSection}
      canGoPrevious={canGoPrevious}
      canGoNext={canGoNext}
      onPrevious={onPrevious}
      onNext={onNext}
      onPreviewReport={onPreviewReport}
      onProceedForReview={onProceedForReview}
      onSubmitForReview={(reviewerId, _comments, latestValue) =>
        onSubmitForReview(reviewerId, latestValue)
      }
      onClose={onClose}
      onOpenFinalDocument={onOpenFinalDocument}
      />
  );
}
