// A task report opened by someone who may only read it (assignment members, the reviewer):
// the live document, read-only, kept up to date as its authors type.
import LiveDocumentEditor from "./LiveDocumentEditor";
import { userColour } from "./userColour";
import { useTaskReportDocument } from "./useTaskReportDocument";

type Props = {
  assignmentId: string;
  taskId: string;
  token: string;
  user: { id: string; name: string };
};

export default function LiveTaskReportViewer({ assignmentId, taskId, token, user }: Props) {
  const report = useTaskReportDocument(assignmentId, taskId, token);
  if (report.error) {
    // Only the owner or their manager may start the report: a 403 here means it has not been started.
    const message = report.error.status === 403 ? "The task owner has not started this report yet." : report.error.message;
    return (
      <p className="live-document__hint" role="status">
        {message}
      </p>
    );
  }
  if (!report.view) return <p className="live-document__hint">Opening the report…</p>;
  return (
    <LiveDocumentEditor
      documentId={report.view.id}
      token={token}
      user={{ id: user.id, name: user.name, colour: userColour(user.id) }}
      ariaLabel="Task report (read-only)"
    />
  );
}
