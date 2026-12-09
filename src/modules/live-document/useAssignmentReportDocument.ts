// Opens a report's live document (created from its stored sections on first use).
import { useCallback, useEffect, useRef, useState } from "react";
import { openMemoDocument } from "../memos/memoApi";
import { openAssignmentReportDocument, openMeetingMinutesDocument, openResearchReportDocument, type DocumentView } from "./liveDocumentApi";

function useOpenedReportDocument(id: string | undefined, token: string, open: (id: string, token: string) => Promise<DocumentView>) {
  const [view, setView] = useState<DocumentView | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!id || !token) return;
    const current = ++request.current;
    try {
      const next = await open(id, token);
      if (current !== request.current) return;
      setView(next);
      setError(null);
    } catch (caught) {
      if (current !== request.current) return;
      const status = Number((caught as { status?: number })?.status ?? 0);
      setError({ status, message: caught instanceof Error && caught.message ? caught.message : "The report could not be opened." });
    }
  }, [id, token, open]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  return { view, error, reload: load };
}

export const useAssignmentReportDocument = (reportId: string | undefined, token: string) =>
  useOpenedReportDocument(reportId, token, openAssignmentReportDocument);

export const useResearchReportDocument = (projectId: string | undefined, token: string) =>
  useOpenedReportDocument(projectId, token, openResearchReportDocument);

export const useMeetingMinutesDocument = (meetingId: string | undefined, token: string) =>
  useOpenedReportDocument(meetingId, token, openMeetingMinutesDocument);

export const useMemoDocument = (memoId: string | undefined, token: string) =>
  useOpenedReportDocument(memoId, token, openMemoDocument);
