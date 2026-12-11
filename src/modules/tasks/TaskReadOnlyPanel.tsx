import { whyDisabled } from "../../components/whyDisabled";
import { lazy, Suspense, useState, type ReactNode } from "react";
import type { ApiAssignmentTask } from "../../api";

const LiveTaskReportViewer = lazy(() => import("../live-document/LiveTaskReportViewer"));

type Props = {
  task: ApiAssignmentTask;
  isReviewer: boolean;
  contributionStatus: string;
  previewBusy: boolean;
  reviewControls: ReactNode;
  onOpenSubmittedReport: () => void;
  /** Read the task report as it is being written (live document, read-only). */
  liveReport?: { assignmentId: string; token: string; user: { id: string; name: string } };
};

export default function TaskReadOnlyPanel({
  task,
  isReviewer,
  contributionStatus,
  previewBusy,
  reviewControls,
  onOpenSubmittedReport,
  liveReport,
}: Props) {
  const [readingReport, setReadingReport] = useState(false);
  const canOpenSubmittedReport = [
    "Ready for Integration",
    "Integrated",
    "Accepted",
  ].includes(contributionStatus);

  return (
    <div className="task-workspace-readonly task-screen-body">
      <strong>{isReviewer ? "Review access" : "View only"}</strong>

      <p>
        {isReviewer
          ? `You are the assigned reviewer for ${
              task.owner_name || "this researcher"
            }'s task report.`
          : `This task is assigned to ${
              task.owner_name || "another team member"
            }.`}
      </p>

      <section>
        <span className="workspace-eyebrow">WORK NOTES</span>
        <p>{task.notes || "No work notes have been saved yet."}</p>
      </section>

      {liveReport && (
        <section className="task-readonly-live-report">
          <span className="workspace-eyebrow">TASK REPORT</span>
          <button type="button" aria-expanded={readingReport} onClick={() => setReadingReport((open) => !open)}>
            {readingReport ? "Hide the report" : "Read the report"}
          </button>
          {readingReport && (
            <Suspense fallback={<p className="live-document__hint">Opening the report…</p>}>
              <LiveTaskReportViewer
                assignmentId={liveReport.assignmentId}
                taskId={task.id}
                token={liveReport.token}
                user={liveReport.user}
              />
            </Suspense>
          )}
        </section>
      )}

      {canOpenSubmittedReport && (
        <button title={whyDisabled(previewBusy, [previewBusy, "Please wait: opening the report."])}
          type="button"
          className="task-review-open-report"
          disabled={previewBusy}
          onClick={onOpenSubmittedReport}
        >
          {previewBusy ? "Opening report..." : "Open submitted report"}
        </button>
      )}

      {reviewControls}
    </div>
  );
}
