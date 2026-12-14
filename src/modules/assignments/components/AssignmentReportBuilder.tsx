
import { lazy, Suspense, useMemo, useState } from "react";
import {
  api,
  type DocumentTemplate,
  type GeneratedDocument,
} from "../../../api";
import { createPortal } from "react-dom";
import TaskSectionWorkspace, { type WorkspaceLiveDocument } from "./TaskSectionWorkspace";
import { useAssignmentReportDocument } from "../../live-document/useAssignmentReportDocument";
import { userColour } from "../../live-document/userColour";
import { confirmAction } from "../../../components/ConfirmAction";
import {
  assignmentReportTemplates,
} from "../../report-builder";
const AssignmentReportReader = lazy(() => import("./AssignmentReportReader"));

type Member = { id: string; name: string; role: string };
type ReviewerOption = { id: string; name: string; role: string };
type Props = {
  token: string;
  document: GeneratedDocument;
  templates: DocumentTemplate[];
  members: Member[];
  currentUserName: string;
  currentUserId?: string;
  assignmentTitle?: string;
  linkedTasks?: { id: string; title: string; status?: string }[];
  taskCount?: number;
  reviewers?: ReviewerOption[];
  canReview: boolean;
  canAdministerAssignment?: boolean;
  canArchiveAssignment?: boolean;
  onArchiveAssignment?: () => void | Promise<void>;
  canEditAssignmentReport?: boolean;
  initialPreview?: boolean;
  onClose: () => void;
  onRefresh: (id: string) => Promise<void>;
  onSubmitForReview?: (
    documentId: string,
    reviewerId: string,
    comments: string,
  ) => Promise<void>;
  onExternalImported?: (
    documentId: string,
    imported: import("../../../api").ExternalAssignmentReportImport,
  ) => Promise<void> | void;
};

const normalizeReportMarkup = (value: string) =>
  String(value || "")
    .replaceAll("\u00c3\u00a2\u00e2\u201a\u00ac\u201d", "—")
    .replaceAll("\u00c3\u00a2\u00e2\u201a\u00ac\u00c2\u009d", "”")
    .replaceAll("\u00c3\u201a\u00c2\u00b7", "·")
    .replaceAll("\u00c2\u00b7", "·");

/**
 * An editable assignment report on the live editor: everyone who may edit it works in one A4
 * document at the same time, and every edit is stored as it is typed. Submitting writes the
 * live sections back into the report (the reader, the version record and the exports use them).
 */
function LiveAssignmentReportBuilder({
  token,
  document: report,
  templates,
  assignmentTitle,
  currentUserId,
  currentUserName,
  reviewers = [],
  onClose,
  onRefresh,
  onSubmitForReview,
}: Props) {
  const opened = useAssignmentReportDocument(report.id, token);
  const view = opened.view;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"info" | "success" | "error">("info");
  const [recallBusy, setRecallBusy] = useState(false);
  const reviewerOptions = useMemo(
    () => reviewers.filter((reviewer) => reviewer.id !== currentUserId),
    [reviewers, currentUserId],
  );
  const templateOptions = useMemo(
    () =>
      assignmentReportTemplates(templates).map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        sections: item.sections,
      })),
    [templates],
  );

  if (!view || !currentUserId) {
    return createPortal(
      <div className="section-workspace-backdrop app2-report-builder" role="dialog" aria-modal="true" aria-label="Assignment Report">
        <div className="report-loading" role={opened.error ? "alert" : "status"}>
          {opened.error ? opened.error.message : "Opening the Assignment Report…"}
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
    canManage: editable && Boolean(report.can_submit_report ?? report.can_edit_report),
    onDocumentChanged: () => void opened.reload(),
  };

  const reviewerLabel = report.reviewer_name || "the reviewer";
  const recallReport = async () => {
    if (!(await confirmAction({
      title: "Recall this assignment report?",
      message: `The report comes back as a draft, and ${reviewerLabel} is told that nothing is needed until it is submitted again.`,
      consequences: ["You and your co-authors can edit it again.", "Submit it again when it is ready; the reviewer sees the new version."],
      confirmLabel: "Recall report",
    }))) return;
    setRecallBusy(true);
    try {
      await api.recallAssignmentReport(token, report.id);
      await opened.reload();
      await onRefresh(report.id);
      setTone("success");
      setMessage(`Report recalled. It is a draft again and ${reviewerLabel} has been told.`);
    } catch (error) {
      setTone("error");
      setMessage(error instanceof Error ? error.message : "The report could not be recalled.");
    } finally {
      setRecallBusy(false);
    }
  };
  const lockNotice = report.status === "Submitted" || report.status === "Under Review"
    ? {
        reason: report.status === "Submitted" ? `it was submitted to ${reviewerLabel} for review` : `${reviewerLabel} is reviewing it`,
        actor: reviewerLabel,
        opensFor: "returns it for changes",
        onRecall: report.status === "Submitted" && (report.submitted_by === currentUserId || report.created_by === currentUserId)
          ? () => void recallReport()
          : undefined,
        recallBusy,
      }
    : undefined;

  const run = async (work: () => Promise<void>, success: string, failure: string) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
      setTone("success");
      setMessage(success);
    } catch (error) {
      // Cancel in the confirm dialog: nothing happened, so nothing to report.
      if ((error as { cancelled?: boolean })?.cancelled) return;
      setTone("error");
      setMessage(error instanceof Error ? error.message : failure);
      throw error;
    } finally {
      setBusy(false);
    }
  };

  return (
    <TaskSectionWorkspace
      liveDocument={liveDocument}
      workspaceVariant="assignment-report"
      lockNotice={lockNotice}
      versionCompare={{ area: "assignment", id: report.id }}
      title={normalizeReportMarkup(report.title)}
      reportTitle={normalizeReportMarkup(report.title)}
      contextTitle={assignmentTitle ? `${assignmentTitle} — Assignment Report` : normalizeReportMarkup(report.title)}
      reportDocumentMode="blank"
      documentFrameMeta={{
        reference: report.reference,
        assignment: assignmentTitle || normalizeReportMarkup(report.title),
        preparedBy: report.created_by_name,
        reviewer: report.reviewer_name || "Not assigned",
        status: report.status,
        version: `v${report.version}`,
        classification: report.classification || "Official",
      }}
      mode={editable ? "edit" : "review"}
      isEditable={editable}
      status={view.locked ? "In Review" : "Draft"}
      value=""
      busy={busy}
      statusMessage={message}
      statusTone={tone}
      templateOptions={templateOptions}
      currentTemplateId={view.templateId || report.template_id}
      reviewerOptions={reviewerOptions}
      canSubmitForReview={Boolean(onSubmitForReview && report.can_submit_report !== false)}
      submissionReady
      readySectionCount={view.sections.length}
      totalSectionCount={view.sections.length}
      sectionCount={view.sections.length}
      externalReport={report.external_import || undefined}
      canImportExternalReport={editable}
      onImportExternalReport={(file: File) =>
        run(
          async () => {
            await api.importAssignmentReport(token, report.id, file);
            await onRefresh(report.id);
          },
          `${file.name} imported as the external report for formal review. The original file is preserved unchanged.`,
          "The external report could not be imported.",
        )
      }
      onOpenExternalReport={() =>
        report.external_import
          ? api.openImportedAssignmentReport(token, report.id, report.external_import.original_name, report.external_import.mime_type)
          : Promise.resolve()
      }
      onSubmitForReview={(reviewerId: string, comments: string) =>
        run(
          async () => {
            await onSubmitForReview?.(report.id, reviewerId, comments);
            await opened.reload();
            await onRefresh(report.id);
          },
          "Report submitted to the assigned reviewer.",
          "The report could not be submitted.",
        )
      }
      onChange={() => {}}
      onClose={onClose}
      onSave={async () => true}
    />
  );
}

export default function AssignmentReportBuilder(props: Props) {
  if (props.document.context === "Assignment") {
    const lockedForReview = ["Submitted", "Under Review", "Approved", "Final"].includes(
      props.document.status,
    );
    if (props.initialPreview || lockedForReview) {
      return (
        <Suspense fallback={<div className="session-message">Opening report reader...</div>}>

          <AssignmentReportReader
          token={props.token}
          document={props.document}
          assignmentTitle={props.assignmentTitle}
          onClose={props.onClose}
        />

        </Suspense>
      );
    }
    // A section owner may edit their part of the live report too (the server decides finally).
    const ownsSection = Boolean(
      props.currentUserId && props.document.sections.some((item) => item.owner_id === props.currentUserId),
    );
    const canEdit = Boolean(
      (props.document.can_edit_report ?? props.canEditAssignmentReport) || ownsSection,
    );
    if (!canEdit) {
      return (
        <div className="document-builder-backdrop">
          <section className="document-builder-shell" aria-label="Assignment report access">
            <header className="document-builder-header">
              <div>
                <small>ASSIGNMENT REPORT</small>
                <h2>Report builder access</h2>
                <p>
                  This report is assigned to {props.document.created_by_name || "the designated report builder"}.
                </p>
              </div>
              <div className="document-builder-state">
                <b>READ ONLY</b>
                <span>{props.document.status}</span>
                <button type="button" onClick={props.onClose}>Close</button>
              </div>
            </header>
            <div className="document-builder-message info">
              You are not the assigned report builder. Ask the Assignment Lead or a Research Manager if responsibility should be reassigned.
            </div>
          </section>
        </div>
      );
    }
    return <LiveAssignmentReportBuilder {...props} />;
  }
  return null;
}
