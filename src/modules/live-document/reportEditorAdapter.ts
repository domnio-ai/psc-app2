// The task report workspace's ribbon drives its editor through App2LexicalReportEditorHandle.
// For a live document the same ribbon drives LiveDocumentEditor through this adapter. Whole-
// content replacement (setHTML) is refused: in a shared document it would overwrite everyone's
// work, so template changes and restores go through applyDocument instead.
import type { App2LexicalReportEditorHandle } from "../report-editor/App2LexicalReportEditor";
import type { LiveDocumentEditorHandle } from "./LiveDocumentEditor";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A data: URL (the ribbon prepares images that way) as a File for upload. */
const fileFromDataUrl = async (src: string, alt?: string) => {
  const blob = await (await fetch(src)).blob();
  const extension = blob.type.split("/")[1] || "png";
  return new File([blob], `${(alt || "image").replace(/[^\w.-]+/g, "-")}.${extension}`, { type: blob.type });
};

export function reportEditorAdapter(live: LiveDocumentEditorHandle): App2LexicalReportEditorHandle {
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
