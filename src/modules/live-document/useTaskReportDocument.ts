// Opens a task's live report document (creating it for its owner or their manager on first use).
import { useCallback, useEffect, useRef, useState } from "react";
import { openTaskReportDocument, type DocumentView } from "./liveDocumentApi";

export function useTaskReportDocument(assignmentId: string | undefined, taskId: string | undefined, token: string) {
  const [view, setView] = useState<DocumentView | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!assignmentId || !taskId || !token) return;
    const current = ++request.current;
    try {
      const next = await openTaskReportDocument(assignmentId, taskId, token);
      if (current !== request.current) return;
      setView(next);
      setError(null);
    } catch (caught) {
      if (current !== request.current) return;
      const status = Number((caught as { status?: number })?.status ?? 0);
      setError({ status, message: caught instanceof Error && caught.message ? caught.message : "The report could not be opened." });
    }
  }, [assignmentId, taskId, token]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  return { view, error, reload: load };
}
