// REST client for memos (backend/src/live-documents/memo-routes.js).
import type { DocumentView } from "../live-document/liveDocumentApi";

const API_URL = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000/api").replace(/\/+$/, "");

export const MEMO_CLASSIFICATIONS = ["PUBLIC", "INTERNAL", "CONFIDENTIAL", "RESTRICTED"] as const;
export type MemoClassification = (typeof MEMO_CLASSIFICATIONS)[number];
export type MemoStatus = "Draft" | "In Review" | "Returned" | "Approved";
export const MEMO_MAX_APPROVERS = 5;

export type MemoListItem = {
  id: string;
  reference: string;
  subject: string;
  status: MemoStatus;
  classification: MemoClassification;
  authorName: string;
  mine: boolean;
  awaitingMe: boolean;
  repositoryDocumentId: string | null;
  updatedAt: string;
};

export type MemoApprover = {
  position: number;
  id: string;
  name: string;
  role: string;
  state: "approved" | "current" | "waiting";
};

export type Memo = {
  id: string;
  reference: string;
  subject: string;
  to: string;
  cc: string;
  classification: MemoClassification;
  status: MemoStatus;
  currentStep: number | null;
  author: { id: string; name: string; role: string; division: string } | null;
  approvers: MemoApprover[];
  history: { id: string; action: string; step: number | null; note: string; actorName: string; createdAt: string }[];
  documentId: string | null;
  repositoryDocumentId: string | null;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  permissions: { edit: boolean; submit: boolean; withdraw: boolean; decide: boolean };
};

export type ApproverOption = { id: string; name: string; role: string; division: string };

export type MemoInput = {
  subject: string;
  to: string;
  cc: string;
  classification: MemoClassification;
  approverIds: string[];
};

async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    throw new Error("REDESY could not reach its API.");
  }
  if (!response.ok) {
    let message = `The request failed (${response.status}).`;
    try {
      const body = await response.json();
      if (body && typeof body.error === "string") message = body.error;
    } catch {
      /* not JSON */
    }
    throw Object.assign(new Error(message), { status: response.status });
  }
  return (await response.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const id = (memoId: string) => encodeURIComponent(memoId);

export const listMemos = (token: string) => request<MemoListItem[]>("/memos", token);
export const listApproverOptions = (token: string) => request<ApproverOption[]>("/memos/approver-options", token);
export const createMemo = (token: string, input: MemoInput) => request<Memo>("/memos", token, json("POST", input));
export const fetchMemo = (token: string, memoId: string) => request<Memo>(`/memos/${id(memoId)}`, token);
export const updateMemo = (token: string, memoId: string, input: Partial<MemoInput>) =>
  request<Memo>(`/memos/${id(memoId)}`, token, json("PATCH", input));
export const openMemoDocument = (memoId: string, token: string) =>
  request<DocumentView>(`/memos/${id(memoId)}/document`, token, json("POST", {}));
export const submitMemo = (token: string, memoId: string) => request<Memo>(`/memos/${id(memoId)}/submit`, token, json("POST", {}));
export const approveMemo = (token: string, memoId: string, note: string) =>
  request<Memo>(`/memos/${id(memoId)}/approve`, token, json("POST", { note }));
export const returnMemo = (token: string, memoId: string, note: string) =>
  request<Memo>(`/memos/${id(memoId)}/return`, token, json("POST", { note }));
/** Saves the memo as a PDF in the standard PSC internal-memo layout. */
export async function downloadMemoPdf(token: string, memoId: string, reference: string) {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/memos/${id(memoId)}/pdf`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new Error("REDESY could not reach its API.");
  }
  if (!response.ok) {
    let message = `The PDF could not be made (${response.status}).`;
    try {
      const body = await response.json();
      if (body && typeof body.error === "string") message = body.error;
    } catch {
      /* not JSON */
    }
    throw new Error(message);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `Memo ${reference}.pdf`.replace(/[\\/:*?"<>|]+/g, "-");
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const withdrawMemo = (token: string, memoId: string) => request<Memo>(`/memos/${id(memoId)}/withdraw`, token, json("POST", {}));
