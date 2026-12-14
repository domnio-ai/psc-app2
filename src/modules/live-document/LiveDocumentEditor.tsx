// The live report document editor: Tiptap 3 + Yjs, synced through the collab service, with an
// offline copy in IndexedDB. Drop-in shaped for the report toolbars (same handle command names
// as ReportEditorHandle).
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject, type Ref } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { ReportImage, isAllowedImageSrc, reportExtensions } from "@live-schema/extensions.js";
import { PageBreaks } from "./pageBreaks";
import { ensureSectionIds } from "@live-schema/report-section.js";
import * as Y from "yjs";
import { relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import ConnectionStatus, { liveDocumentStatus, useSteadyStatus, type LiveDocumentStatus } from "./ConnectionStatus";
import {
  findInEditor,
  listEditorSections,
  replaceAllInEditor,
  replaceInEditor,
  runEditorCommand,
  type FindOptions,
  type FindResult,
  type LiveDocumentSection,
} from "./editorCommands";
import {
  DOCUMENT_IMAGE_MAX_BYTES,
  DOCUMENT_IMAGE_TYPES,
  displayImageSource,
  uploadDocumentImage,
} from "./liveDocumentApi";
import { useLiveDocument, type LiveSession, type Peer } from "./useLiveDocument";
import "./live-document.css";

/** Formatting at the cursor or selection, for the toolbar's lit-up states. */
export type LiveDocumentFormats = {
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; superscript: boolean; subscript: boolean;
  bulletList: boolean; orderedList: boolean; align: "left" | "center" | "right" | "justify";
};
export type { FindResult, LiveDocumentSection, LiveDocumentStatus };

export type LiveDocumentEditorHandle = {
  focus: () => void;
  executeCommand: (name: string, argument?: string) => boolean;
  /** Uploads the image, then inserts its asset URL at the cursor. */
  insertImageFile: (file: File) => Promise<boolean>;
  /** Inserts HTML at the cursor; it is parsed with the report schema, so unknown markup is dropped. */
  insertHTML: (html: string) => boolean;
  find: (query: string, options?: FindOptions) => FindResult;
  replace: (query: string, replacement: string, options?: { matchCase?: boolean }) => FindResult;
  replaceAll: (query: string, replacement: string, options?: { matchCase?: boolean }) => number;
  getSections: () => LiveDocumentSection[];
  /** Replaces the whole content in one transaction (a template change or a snapshot restore). */
  applyDocument: (json: JSONContent, origin: "template" | "restore") => boolean;
  /** The document as the editor holds it now (empty doc before the editor is ready). */
  getDocument: () => JSONContent;
  /** The status line's current text ("Saved" once every change reached the server). */
  getStatus: () => LiveDocumentStatus;
  /** The document as HTML (schema rendering, as the server renders it). */
  getHTML: () => string;
  /** Puts the cursor at the start of a section's title and scrolls it into view. */
  scrollToSection: (sectionId: string) => boolean;
};

export type LiveDocumentUser = { id: string; name: string; colour: string };

/** Someone else in the document, and the section their cursor is in (null: not placed yet). */
export type LiveDocumentPeer = { clientId: number; userId: string; name: string; colour: string; sectionId: string | null };

type LiveDocumentEditorProps = {
  documentId: string;
  user: LiveDocumentUser;
  /** The session JWT; a new value (after signing in again) reconnects without losing edits. */
  token: string;
  onStatus?: (status: LiveDocumentStatus) => void;
  onSectionsChange?: (sections: LiveDocumentSection[]) => void;
  /** The formatting at the cursor or selection, for lighting up the toolbar as Word does. */
  onFormatsChange?: (formats: LiveDocumentFormats) => void;
  /** Whether any section has text beyond its title, reported when that changes. */
  onHasTextChange?: (hasText: boolean) => void;
  /** Who else has the document open, reported when that or their section changes. */
  onPeersChange?: (peers: LiveDocumentPeer[]) => void;
  /** Show the status line and avatars above the page (off when the page's frame shows them). */
  statusBar?: boolean;
  ariaLabel?: string;
  className?: string;
  ref?: Ref<LiveDocumentEditorHandle>;
};

/** The report section holding each peer's cursor. */
function peerSections(editor: Editor, peers: Peer[]): LiveDocumentPeer[] {
  const binding = ySyncPluginKey.getState(editor.state)?.binding as
    | { doc: Y.Doc; type: Y.XmlFragment; mapping: Map<Y.AbstractType<unknown>, unknown> }
    | undefined;
  return peers.map((peer) => {
    let sectionId: string | null = null;
    const anchor = peer.cursor?.anchor;
    if (binding && anchor) {
      try {
        const position = relativePositionToAbsolutePosition(
          binding.doc,
          binding.type,
          Y.createRelativePositionFromJSON(anchor),
          binding.mapping as never,
        );
        if (position !== null && position <= editor.state.doc.content.size) {
          const resolved = editor.state.doc.resolve(position);
          for (let depth = resolved.depth; depth > 0; depth -= 1) {
            const node = resolved.node(depth);
            if (node.type.name === "reportSection") {
              sectionId = String(node.attrs.sectionId ?? "") || null;
              break;
            }
          }
        }
      } catch {
        sectionId = null;
      }
    }
    return { clientId: peer.clientId, userId: peer.userId, name: peer.name, colour: peer.colour, sectionId };
  });
}

const isDocumentImage = (blob: Blob) => (DOCUMENT_IMAGE_TYPES as readonly string[]).includes(blob.type);

/** Decodes a base64 data: URI image into a Blob (no fetch: CSP may not allow data: requests). */
function dataUriToBlob(uri: string): Blob | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/is.exec(uri.trim());
  if (!match) return null;
  try {
    const raw = match[2] ? atob(match[3]!.replace(/\s+/g, "")) : decodeURIComponent(match[3]!);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: match[1]!.toLowerCase() });
  } catch {
    return null;
  }
}

/** ReportImage whose <img> loads assets with the current asset token, never stored in the document. */
const createDisplayImage = (assetToken: RefObject<string>, assetTokenEvents: RefObject<EventTarget>) =>
  ReportImage.extend({
    addNodeView() {
      return ({ node }) => {
        const image = document.createElement("img");
        let shown: string | null = null;
        let shownWithToken = false;
        const show = (src: string) => {
          shownWithToken = Boolean(assetToken.current);
          image.src = displayImageSource(src, assetToken.current);
        };
        const render = (current: typeof node) => {
          const { src, alt, title, width, height } = current.attrs as Record<string, string | null>;
          for (const [name, value] of Object.entries({ alt, title, width, height })) {
            if (value === null || value === undefined || value === "") image.removeAttribute(name);
            else image.setAttribute(name, String(value));
          }
          // Only when the stored source changes: a new token alone must not reload the image.
          if (src !== shown) {
            shown = src ?? null;
            if (typeof src === "string" && isAllowedImageSrc(src)) show(src);
            else image.removeAttribute("src");
          }
        };
        // Shown before the first asset token arrived (or for another document): load it now.
        const onToken = () => {
          if (!shownWithToken && shown && isAllowedImageSrc(shown)) show(shown);
        };
        assetTokenEvents.current.addEventListener("change", onToken);
        render(node);
        return {
          dom: image,
          destroy: () => assetTokenEvents.current.removeEventListener("change", onToken),
          update: (updated) => {
            if (updated.type !== node.type) return false;
            render(updated);
            return true;
          },
        };
      };
    },
  });

/** Mounted once the Y.Doc and provider exist; owns the Tiptap editor. */
/**
 * A collaborator's caret: an empty, non-editable mark whose name label CSS draws from
 * `data-name`. The default caret holds the name as text inside the paragraph, and typing at the
 * spot of such a caret could store a keystroke as the wrong character or in the wrong place
 * (acceptance test A3). With no text of its own, the caret gives the browser nothing to type into.
 */
const renderCaret = (user: Record<string, unknown>) => {
  const caret = document.createElement("span");
  caret.classList.add("collaboration-carets__caret");
  caret.contentEditable = "false";
  const colour = typeof user.color === "string" && /^#[0-9a-f]{3,8}$/i.test(user.color) ? user.color : "#6b7280";
  caret.style.borderColor = colour;
  caret.style.setProperty("--caret-colour", colour);
  caret.dataset.name = typeof user.name === "string" ? user.name : "";
  return caret;
};

function LiveDocumentSurface({
  session,
  user,
  editable,
  ariaLabel,
  assetToken,
  assetTokenEvents,
  onEditor,
  onPasteImages,
  onPasteHtmlWithImages,
}: {
  session: LiveSession;
  user: LiveDocumentUser;
  editable: boolean;
  ariaLabel: string;
  assetToken: RefObject<string>;
  assetTokenEvents: RefObject<EventTarget>;
  onEditor: (editor: Editor | null) => void;
  onPasteImages: (files: File[]) => void;
  onPasteHtmlWithImages: (html: string) => void;
}) {
  const handlers = useRef({ onPasteImages, onPasteHtmlWithImages });
  handlers.current = { onPasteImages, onPasteHtmlWithImages };

  const extensions = useMemo(() => {
    const DisplayImage = createDisplayImage(assetToken, assetTokenEvents);
    return [
      ...reportExtensions({ collaboration: true }).map((extension) => (extension.name === "image" ? DisplayImage : extension)),
      PageBreaks,
      Collaboration.configure({ document: session.ydoc, field: "default" }),
      CollaborationCaret.configure({
        provider: session.provider,
        user: { id: user.id, name: user.name, color: user.colour },
        render: renderCaret,
      }),
    ];
    // The caret's user is set once per session; a renamed user shows on the next open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, assetToken, assetTokenEvents]);

  const takeImages = (view: EditorView, transfer: DataTransfer | null) => {
    if (!view.editable || !transfer) return false;
    const files = Array.from(transfer.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (files.length) {
      handlers.current.onPasteImages(files);
      return true;
    }
    const html = transfer.getData("text/html");
    if (html && /<img[^>]+src\s*=\s*["']?\s*data:/i.test(html)) {
      handlers.current.onPasteHtmlWithImages(html);
      return true;
    }
    return false;
  };

  const editor = useEditor(
    {
      extensions,
      editable,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-label": ariaLabel,
          "aria-multiline": "true",
          class: "live-document__content",
          spellcheck: "true",
        },
        // Images never enter the document as base64: they are uploaded, then inserted by URL.
        handlePaste: (view, event) => {
          if (!takeImages(view, event.clipboardData)) return false;
          event.preventDefault();
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved || !takeImages(view, (event as DragEvent).dataTransfer)) return false;
          event.preventDefault();
          return true;
        },
      },
    },
    [extensions],
  );

  useEffect(() => {
    if (editor && editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    onEditor(editor);
    return () => onEditor(null);
  }, [editor, onEditor]);

  return <EditorContent editor={editor} className="live-document__surface" />;
}

export default function LiveDocumentEditor({
  documentId,
  user,
  token,
  onStatus,
  onSectionsChange,
  onFormatsChange,
  onHasTextChange,
  onPeersChange,
  statusBar = true,
  ariaLabel = "Report document",
  className,
  ref,
}: LiveDocumentEditorProps) {
  const live = useLiveDocument({ documentId, token, userId: user.id });
  const { view, connection, session, assetTokenRef, assetTokenEvents, tokenRef } = live;
  const editorRef = useRef<Editor | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const locked = Boolean(view?.locked);
  // Without a DocumentView yet (the API is unreachable, retrying), the scope the collab server
  // granted decides, so the report stays editable while the REST API is briefly down.
  const canEdit = view ? view.access === "edit" && !locked : connection.scope === "read-write";
  const editable = canEdit && connection.scope !== "readonly" && connection.problem !== "access";
  const status = liveDocumentStatus({ connection, canEdit, locked });
  // Shown without the per-keystroke Saving/Saved flicker; getStatus() keeps the exact one.
  const shownStatus = useSteadyStatus(status);

  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => onStatusRef.current?.(shownStatus), [shownStatus]);

  // Who else is here and in which section, reported when that changes (not on every keystroke).
  const onPeersRef = useRef(onPeersChange);
  onPeersRef.current = onPeersChange;
  const { peers } = live;
  useEffect(() => {
    if (!onPeersRef.current) return;
    let last = "";
    const report = () => {
      const next = editor
        ? peerSections(editor, peers)
        : peers.map((peer) => ({ clientId: peer.clientId, userId: peer.userId, name: peer.name, colour: peer.colour, sectionId: null }));
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      onPeersRef.current?.(next);
    };
    report();
    if (!editor) return;
    editor.on("update", report);
    return () => {
      editor.off("update", report);
    };
  }, [editor, peers]);

  const handleEditor = useCallback((next: Editor | null) => {
    editorRef.current = next;
    setEditor(next);
  }, []);

  // The formatting at the cursor, reported when it changes (selection moves or text is formatted).
  const onFormatsRef = useRef(onFormatsChange);
  onFormatsRef.current = onFormatsChange;
  useEffect(() => {
    if (!editor) return;
    let last = "";
    const report = () => {
      const align = (["center", "right", "justify"] as const).find((value) => editor.isActive({ textAlign: value })) || "left";
      const formats: LiveDocumentFormats = {
        bold: editor.isActive("bold"), italic: editor.isActive("italic"), underline: editor.isActive("underline"),
        strike: editor.isActive("strike"), superscript: editor.isActive("superscript"), subscript: editor.isActive("subscript"),
        bulletList: editor.isActive("bulletList"), orderedList: editor.isActive("orderedList"), align,
      };
      const key = JSON.stringify(formats);
      if (key === last) return;
      last = key;
      onFormatsRef.current?.(formats);
    };
    report();
    editor.on("selectionUpdate", report);
    editor.on("transaction", report);
    return () => {
      editor.off("selectionUpdate", report);
      editor.off("transaction", report);
    };
  }, [editor]);

  // Sections for the outline, reported when they change.
  const onSectionsRef = useRef(onSectionsChange);
  onSectionsRef.current = onSectionsChange;
  const onHasTextRef = useRef(onHasTextChange);
  onHasTextRef.current = onHasTextChange;
  useEffect(() => {
    if (!editor) return;
    let last = "";
    let lastHasText: boolean | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      let hasText = false;
      editor.state.doc.forEach((node) => {
        if (hasText || node.type.name !== "reportSection") return;
        node.forEach((child, _offset, index) => {
          if (index > 0 && child.textContent.trim()) hasText = true;
        });
      });
      if (hasText !== lastHasText) {
        lastHasText = hasText;
        onHasTextRef.current?.(hasText);
      }
      const sections = listEditorSections(editor);
      const key = JSON.stringify(sections);
      if (key === last) return;
      last = key;
      onSectionsRef.current?.(sections);
    };
    // Word counts change on every keystroke: report at most a few times a second while typing.
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(report, 250);
    };
    report();
    editor.on("update", schedule);
    return () => {
      clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor]);

  /** Uploads one image; returns its stored URL, or null (with a notice) when it cannot be used. */
  const uploadImage = useCallback(
    async (image: Blob, name = "image") => {
      if (!isDocumentImage(image)) {
        setNotice(`${name} was not added: only PNG, JPEG, GIF and WebP images can go in a report.`);
        return null;
      }
      if (image.size > DOCUMENT_IMAGE_MAX_BYTES) {
        setNotice(`${name} was not added: images must be 25 MB or smaller.`);
        return null;
      }
      try {
        return (await uploadDocumentImage(documentId, tokenRef.current, image)).url;
      } catch (error) {
        setNotice(`${name} was not added: ${error instanceof Error ? error.message : "the upload failed."}`);
        return null;
      }
    },
    [documentId, tokenRef],
  );

  const insertImageFile = useCallback(
    async (file: File) => {
      if (!editorRef.current?.isEditable) return false;
      const url = await uploadImage(file, file.name || "The image");
      const current = editorRef.current;
      if (!url || !current?.isEditable) return false;
      const inserted = current.chain().focus().setImage({ src: url, alt: file.name ? file.name.replace(/\.[^.]+$/, "") : "" }).run();
      // Leave the cursor after the image, not on it: the next paste or keystroke must not replace it.
      const { state } = current;
      if (inserted && state.selection instanceof NodeSelection) {
        const after = state.selection.to;
        const next = state.doc.resolve(after).nodeAfter;
        const tr = state.tr;
        // Into the following paragraph, or a new empty one when the image ends its section.
        if (!next?.isTextblock) tr.insert(after, state.schema.nodes.paragraph!.create());
        current.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
      }
      return inserted;
    },
    [uploadImage],
  );

  // One upload at a time, each inserted when it is stored: a large paste never blocks typing.
  const pasteImages = useCallback(
    async (files: File[]) => {
      setNotice(null);
      for (const file of files) await insertImageFile(file);
    },
    [insertImageFile],
  );

  const pasteHtmlWithImages = useCallback(
    async (html: string) => {
      setNotice(null);
      const parsed = new DOMParser().parseFromString(html, "text/html");
      for (const image of Array.from(parsed.querySelectorAll("img"))) {
        const src = image.getAttribute("src") ?? "";
        if (!/^\s*data:/i.test(src)) continue;
        const blob = dataUriToBlob(src);
        const url = blob ? await uploadImage(blob, image.getAttribute("alt") || "A pasted image") : null;
        if (url) image.setAttribute("src", url);
        else image.remove();
      }
      const current = editorRef.current;
      if (current?.isEditable) current.chain().focus().insertContent(parsed.body.innerHTML).run();
    },
    [uploadImage],
  );

  useImperativeHandle(
    ref,
    (): LiveDocumentEditorHandle => ({
      focus: () => {
        editorRef.current?.commands.focus();
      },
      executeCommand: (name, argument) => (editorRef.current ? runEditorCommand(editorRef.current, name, argument) : false),
      insertImageFile,
      insertHTML: (html) => {
        const current = editorRef.current;
        if (!current?.isEditable) return false;
        return current.chain().focus().insertContent(html).run();
      },
      find: (query, options) => (editorRef.current ? findInEditor(editorRef.current, query, options) : { found: false, index: 0, total: 0 }),
      replace: (query, replacement, options) =>
        editorRef.current ? replaceInEditor(editorRef.current, query, replacement, options) : { found: false, index: 0, total: 0 },
      replaceAll: (query, replacement, options) =>
        editorRef.current ? replaceAllInEditor(editorRef.current, query, replacement, options) : 0,
      getSections: () => (editorRef.current ? listEditorSections(editorRef.current) : []),
      applyDocument: (json, origin) => {
        const current = editorRef.current;
        if (!current?.isEditable) return false;
        // setContent is one transaction, so collaborators see one change (and undo reverts it).
        return current.chain().setMeta("liveDocumentOrigin", origin).setContent(ensureSectionIds(json), { emitUpdate: true }).run();
      },
      getDocument: () => editorRef.current?.getJSON() ?? { type: "doc", content: [] },
      getStatus: () => statusRef.current,
      getHTML: () => editorRef.current?.getHTML() ?? "",
      scrollToSection: (sectionId) => {
        const current = editorRef.current;
        if (!current) return false;
        let position = -1;
        current.state.doc.forEach((node, offset) => {
          if (position < 0 && node.type.name === "reportSection" && node.attrs.sectionId === sectionId) position = offset;
        });
        if (position < 0) return false;
        // Inside the section's title: reportSection opens at `position`, its title one further.
        const selection = TextSelection.near(current.state.doc.resolve(position + 2));
        current.view.dispatch(current.state.tr.setSelection(selection).scrollIntoView());
        const dom = current.view.nodeDOM(position);
        if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: "smooth", block: "start" });
        current.view.focus();
        return true;
      },
    }),
    [insertImageFile],
  );

  return (
    <div className={["live-document", className].filter(Boolean).join(" ")} data-editor-engine="tiptap-yjs">
      {statusBar && <ConnectionStatus status={shownStatus} peers={live.peers} />}
      {notice && (
        <p className="live-document__notice" role="alert">
          {notice}
          <button type="button" className="live-document__notice-close" onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </p>
      )}
      {live.viewError && !view && <p className="live-document__notice" role="alert">{live.viewError}</p>}
      {/* After the first DocumentView answer: editability and the image token come from it. */}
      {session && (view || live.viewError) ? (
        <LiveDocumentSurface
          key={documentId}
          session={session}
          user={user}
          editable={editable}
          ariaLabel={ariaLabel}
          assetToken={assetTokenRef}
          assetTokenEvents={assetTokenEvents}
          onEditor={handleEditor}
          onPasteImages={(files) => void pasteImages(files)}
          onPasteHtmlWithImages={(html) => void pasteHtmlWithImages(html)}
        />
      ) : (
        <p className="live-document__loading">Opening the document…</p>
      )}
    </div>
  );
}
