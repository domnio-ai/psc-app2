// Opens an assignment report's live document (created from its stored sections on first use).
import { useCallback, useEffect, useRef, useState } from "react";
import { openAssignmentReportDocument, type DocumentView } from "./liveDocumentApi";

export function useAssignmentReportDocument(reportId: string | undefined, token: string) {
  const [view, setView] = useState<DocumentView | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!reportId || !token) return;
    const current = ++request.current;
    try {
      const next = await openAssignmentReportDocument(reportId, token);
      if (current !== request.current) return;
      setView(next);
      setError(null);
    } catch (caught) {
      if (current !== request.current) return;
      const status = Number((caught as { status?: number })?.status ?? 0);
      setError({ status, message: caught instanceof Error && caught.message ? caught.message : "The report could not be opened." });
    }
  }, [reportId, token]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  return { view, error, reload: load };
}
