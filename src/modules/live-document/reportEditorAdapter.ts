// The report workspace's ribbon drives its editor through ReportEditorHandle.
// For a live document the same ribbon drives LiveDocumentEditor through this adapter. Whole-
// content replacement (setHTML) is refused: in a shared document it would overwrite everyone's
// work, so template changes and restores go through applyDocument instead.
import type { FindResult } from "./editorCommands";

type ImageAlignment = "left" | "center" | "right";

/** What the report ribbon needs from an editor. */
export type ReportEditorHandle = {
  getHTML: () => string;
  setHTML: (html: string) => boolean;
  focus: () => void;
  executeCommand: (name: string, argument?: string) => boolean;
  insertImage: (src: string, alt?: string, width?: string) => boolean;
  updateImage: (
    image: HTMLImageElement,
    patch: { src?: string; alt?: string; width?: string; alignment?: ImageAlignment },
  ) => boolean;
  removeImage: (image: HTMLImageElement) => boolean;
  /** Insert plain text at the cursor (false when the cursor is not in the report). */
  insertText: (text: string) => boolean;
  /** Insert report HTML (headings, lists, links) at the cursor. */
  insertHTML: (html: string) => boolean;
  /** Select the next (or previous) match after the cursor, wrapping round. */
  find: (query: string, options?: { backwards?: boolean; matchCase?: boolean }) => FindResult;
  /** Replace the selected match, then select the next one. */
  replace: (query: string, replacement: string, options?: { matchCase?: boolean }) => FindResult;
  /** Replace every match; returns how many were replaced. */
  replaceAll: (query: string, replacement: string, options?: { matchCase?: boolean }) => number;
};
import type { LiveDocumentEditorHandle } from "./LiveDocumentEditor";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A data: URL (the ribbon prepares images that way) as a File for upload. */
const fileFromDataUrl = async (src: string, alt?: string) => {
  const blob = await (await fetch(src)).blob();
  const extension = blob.type.split("/")[1] || "png";
  return new File([blob], `${(alt || "image").replace(/[^\w.-]+/g, "-")}.${extension}`, { type: blob.type });
};

export function reportEditorAdapter(live: LiveDocumentEditorHandle): ReportEditorHandle {
  return {
    getHTML: () => live.getHTML(),
    setHTML: () => false,
    focus: () => live.focus(),
    executeCommand: (name, argument) => live.executeCommand(name, argument),
    insertImage: (src, alt) => {
      // Never stored as base64: a data URL is uploaded as an asset first.
      if (!src.startsWith("data:")) return live.insertHTML(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt ?? "")}">`);
      void fileFromDataUrl(src, alt).then((file) => live.insertImageFile(file));
      return true;
    },
    updateImage: () => false,
    removeImage: () => false,
    insertText: (text) => live.insertHTML(escapeHtml(text)),
    insertHTML: (html) => live.insertHTML(html),
    find: (query, options) => live.find(query, options),
    replace: (query, replacement, options) => live.replace(query, replacement, options),
    replaceAll: (query, replacement, options) => live.replaceAll(query, replacement, options),
  };
}
