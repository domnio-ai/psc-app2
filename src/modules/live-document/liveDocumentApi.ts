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
    throw new LiveDocumentApiError("APP2 could not reach its API. Your changes are kept on this computer.", 0);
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
