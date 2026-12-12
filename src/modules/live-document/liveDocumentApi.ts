// REST client for live report documents (backend/src/live-documents/routes.js).
const API_URL = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000/api").replace(/\/+$/, "");

export type DocumentAccess = "edit" | "read" | "none";

export type DocumentSectionView = {
  id: string;
  title: string;
  position: number;
  ownerId: string | null;
  status: string;
};

/** GET /api/documents/:id */
export type DocumentView = {
  id: string;
  kind: string;
  title: string;
  ownerId: string | null;
  templateId: string | null;
  /** The template's look: body font, heading and accent colours (each optional). */
  templateStyle?: { fontFamily?: string; headingColour?: string; accentColour?: string };
  locked: boolean;
  access: DocumentAccess;
  sections: DocumentSectionView[];
  collabUrl: string;
  documentName: string;
  /** 1 h token for image reads (`?access=`); never written into the document. */
  assetToken: string;
};

export type UploadedAsset = { id: string; url: string };

/** Image types the asset endpoint accepts, and its size limit. */
export const DOCUMENT_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const DOCUMENT_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

export class LiveDocumentApiError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 when the API could not be reached. */
    readonly status: number,
  ) {
    super(message);
    this.name = "LiveDocumentApiError";
  }
}

async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    throw new LiveDocumentApiError("REDESY could not reach its API. Your changes are kept on this computer.", 0);
  }
  if (!response.ok) {
    let message = `The request failed (${response.status}).`;
    try {
      const body = await response.json();
      if (body && typeof body.error === "string") message = body.error;
    } catch {
      /* not JSON */
    }
    throw new LiveDocumentApiError(message, response.status);
  }
  return (await response.json()) as T;
}

export const fetchDocumentView = (documentId: string, token: string) =>
  request<DocumentView>(`/documents/${encodeURIComponent(documentId)}`, token);

/** Opens a task's report document, creating it for the task owner or their manager on first use. */
export const openTaskReportDocument = (assignmentId: string, taskId: string, token: string) =>
  request<DocumentView>(
    `/assignments/${encodeURIComponent(assignmentId)}/tasks/${encodeURIComponent(taskId)}/report-document`,
    token,
    jsonBody({}),
  );

/** Opens an assignment report's live document, creating it from the report's stored sections on first use. */
export const openAssignmentReportDocument = (reportId: string, token: string) =>
  request<DocumentView>(`/assignment-reports/${encodeURIComponent(reportId)}/report-document`, token, jsonBody({}));

/** Opens a research project's report document, creating it from the stored report sections. */
export const openResearchReportDocument = (projectId: string, token: string) =>
  request<DocumentView>(`/research/${encodeURIComponent(projectId)}/report-document`, token, jsonBody({}));

/** Opens a meeting's live minutes, creating them from the latest stored minutes version. */
export const openMeetingMinutesDocument = (meetingId: string, token: string) =>
  request<DocumentView>(`/meetings/${encodeURIComponent(meetingId)}/minutes-document`, token, jsonBody({}));

/** Uploads an image as the raw request body; returns the token-free asset URL to store. */
export const uploadDocumentImage = (documentId: string, token: string, image: Blob) =>
  request<UploadedAsset>(`/documents/${encodeURIComponent(documentId)}/assets`, token, {
    method: "POST",
    headers: { "Content-Type": image.type },
    body: image,
  });

const ASSET_PATH = /^\/api\/documents\/[0-9a-f-]{36}\/assets\/[0-9a-f-]{36}$/i;

/**
 * The URL an <img> loads for a stored image source: document assets get `?access=<assetToken>`
 * (an <img> cannot send the Authorization header). The stored source itself stays token-free.
 */
export const displayImageSource = (src: string, assetToken: string) =>
  ASSET_PATH.test(src) && assetToken ? `${src}?access=${encodeURIComponent(assetToken)}` : src;

const jsonBody = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export type TemplateSection = { key: string | null; title: string };
export type ReportTemplate = { id: string; name: string; sections: TemplateSection[] };

/** Active assignment templates (the ones a task report may use). */
export const fetchAssignmentTemplates = async (token: string): Promise<ReportTemplate[]> =>
  (await request<Array<{ id: string; name: string; sections?: TemplateSection[] }>>("/document-templates?context=Assignment", token)).map(
    ({ id, name, sections }) => ({ id, name, sections: Array.isArray(sections) ? sections : [] }),
  );

/** Records the undo snapshot and the new template; the editor then applies the mapping. */
export const changeDocumentTemplate = (documentId: string, token: string, templateId: string) =>
  request<{ snapshotId: string; templateSections: TemplateSection[] }>(
    `/documents/${encodeURIComponent(documentId)}/template-change`,
    token,
    jsonBody({ templateId }),
  );

export type SnapshotReason = "manual" | "submit" | "approve" | "periodic" | "template_change" | "restore" | string;
export type SnapshotSummary = {
  id: string;
  number: number;
  reason: SnapshotReason;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
};

export const fetchSnapshots = (documentId: string, token: string) =>
  request<SnapshotSummary[]>(`/documents/${encodeURIComponent(documentId)}/snapshots`, token);

export const fetchSnapshot = (documentId: string, token: string, snapshotId: string) =>
  request<{ contentJson: unknown; html: string }>(
    `/documents/${encodeURIComponent(documentId)}/snapshots/${encodeURIComponent(snapshotId)}`,
    token,
  );

export const saveVersion = (documentId: string, token: string) =>
  request<{ id: string; number: number }>(`/documents/${encodeURIComponent(documentId)}/snapshots`, token, jsonBody({ reason: "manual" }));

/**
 * Records the current state as a "restore" version and returns the snapshot's content for the
 * editor to apply. `templateId` (undoing a template change) also sets the document's template.
 */
/** Keeps the current text as a version, then returns the version's content; its template is back. */
export const restoreSnapshot = (documentId: string, token: string, snapshotId: string) =>
  request<{ contentJson: unknown; templateId: string | null }>(
    `/documents/${encodeURIComponent(documentId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
    token,
    jsonBody({}),
  );

/** GET /api/documents/:id/export?format=docx|pdf: downloads the document as stored (Word or PDF). */
export async function exportDocument(documentId: string, token: string, format: "docx" | "pdf") {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/documents/${encodeURIComponent(documentId)}/export?format=${format}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    throw new LiveDocumentApiError("REDESY could not reach its API.", 0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new LiveDocumentApiError(
      body && typeof body.error === "string" ? body.error : `The ${format === "pdf" ? "PDF" : "Word"} file could not be prepared (${response.status}).`,
      response.status,
    );
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `report.${format}`;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** One person credited on a document: the report owner, everyone who edited it, and (assignment
 *  reports) each officer whose task report it was assembled from. */
export type DocumentContributor = {
  id: string;
  name: string;
  title: string;
  team: string;
  role: "Lead author" | "Co-author" | "Task contributor";
  edits: number;
  sessions: number;
  firstEditAt: string | null;
  lastEditAt: string | null;
  tasks: { title: string; approvedAt: string | null }[];
  contribution: string;
};

export const fetchDocumentContributors = (documentId: string, token: string) =>
  request<{ contributors: DocumentContributor[] }>(`/documents/${encodeURIComponent(documentId)}/contributors`, token);

export const fetchAssignmentReportContributors = (reportId: string, token: string) =>
  request<{ contributors: DocumentContributor[] }>(`/assignment-reports/${encodeURIComponent(reportId)}/contributors`, token);
