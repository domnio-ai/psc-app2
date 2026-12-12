// Toolbar commands, find/replace and section listing for the live document editor. The command
// names are the ones the report toolbars already send to ReportEditorHandle.
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { isAllowedLinkUri } from "@live-schema/extensions.js";
// Type-only: load the command typings of the extensions the shared schema uses.
import type {} from "@tiptap/starter-kit";
import type {} from "@tiptap/extension-table";
import type {} from "@tiptap/extension-text-align";
import type {} from "@tiptap/extension-image";

export type FindResult = { found: boolean; index: number; total: number };
export type FindOptions = { backwards?: boolean; matchCase?: boolean };
/** One report section for the outline: its words (title excluded) and the sub-headings inside it. */
export type LiveDocumentSection = { sectionId: string; title: string; words: number; headings: { title: string; level: number }[] };

// Stands for a non-text inline node (image, hard break), so text offsets match document positions.
const OBJECT_REPLACEMENT = String.fromCharCode(0xfffc);
const NOT_FOUND: FindResult = { found: false, index: 0, total: 0 };
const HEADING_LEVELS = { h2: 2, h3: 3, h4: 4 } as const;
const TEXT_MARKS = ["bold", "italic", "underline", "strike", "code", "fontSize", "fontFamily", "textColour", "highlight", "superscript", "subscript"] as const;

/** Runs a toolbar command; false when it does not apply here (or the editor is read-only). */
export function runEditorCommand(editor: Editor, name: string, argument?: string): boolean {
  if (!editor.isEditable) return false;
  const chain = () => editor.chain().focus();
  switch (name) {
    case "bold": return chain().toggleBold().run();
    case "italic": return chain().toggleItalic().run();
    case "underline": return chain().toggleUnderline().run();
    case "strikeThrough": return chain().toggleStrike().run();
    case "justifyLeft": return chain().setTextAlign("left").run();
    case "justifyCenter": return chain().setTextAlign("center").run();
    case "justifyRight": return chain().setTextAlign("right").run();
    case "justifyFull": return chain().setTextAlign("justify").run();
    case "formatBlock": {
      if (argument === "p") return chain().setParagraph().run();
      if (argument === "blockquote") return chain().toggleBlockquote().run();
      const level = HEADING_LEVELS[argument as keyof typeof HEADING_LEVELS];
      return level ? chain().setHeading({ level }).run() : false;
    }
    case "insertUnorderedList": return chain().toggleBulletList().run();
    case "insertOrderedList": return chain().toggleOrderedList().run();
    case "indent": return chain().sinkListItem("listItem").run();
    case "outdent": return chain().liftListItem("listItem").run();
    case "createLink": {
      const href = argument?.trim();
      return href && isAllowedLinkUri(href) ? chain().extendMarkRange("link").setLink({ href }).run() : false;
    }
    case "unlink": return chain().extendMarkRange("link").unsetLink().run();
    case "insertTable": return chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case "addRowAfter": return chain().addRowAfter().run();
    case "deleteRow": return chain().deleteRow().run();
    case "addColumnAfter": return chain().addColumnAfter().run();
    case "deleteColumn": return chain().deleteColumn().run();
    case "mergeCells": return chain().mergeCells().run();
    case "splitCell": return chain().splitCell().run();
    case "toggleHeaderRow": return chain().toggleHeaderRow().run();
    case "deleteTable": return chain().deleteTable().run();
    // Collaboration's own undo: only this user's changes, never a collaborator's.
    case "fontSize": {
      // "" clears the size back to the document default.
      const size = Number(argument);
      return Number.isFinite(size) && size > 0
        ? chain().setMark("fontSize", { size: Math.round(size) }).run()
        : chain().unsetMark("fontSize").run();
    }
    // Font, colour and highlight take a value from the shared lists; "" clears them.
    case "fontFamily": return argument ? chain().setMark("fontFamily", { family: argument }).run() : chain().unsetMark("fontFamily").run();
    case "textColour": return argument ? chain().setMark("textColour", { colour: argument }).run() : chain().unsetMark("textColour").run();
    case "highlight": return argument ? chain().setMark("highlight", { colour: argument }).run() : chain().unsetMark("highlight").run();
    case "superscript": return chain().unsetMark("subscript").toggleMark("superscript").run();
    case "subscript": return chain().unsetMark("superscript").toggleMark("subscript").run();
    case "undo": return chain().undo().run();
    case "redo": return chain().redo().run();
    case "removeFormat": {
      // Text formatting only: links and comment anchors stay.
      let next = chain();
      for (const mark of TEXT_MARKS) next = next.unsetMark(mark);
      return next.run();
    }
    default: return false;
  }
}

type Match = { from: number; to: number };

/** Every match of `query` in the document; a match may span formatting but not blocks. */
function findMatches(doc: ProseMirrorNode, query: string, matchCase: boolean): Match[] {
  if (!query) return [];
  const needle = matchCase ? query : query.toLocaleLowerCase();
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // One character per document position of the block's inline content.
    let text = "";
    node.forEach((child) => {
      text += child.isText ? child.text! : OBJECT_REPLACEMENT.repeat(child.nodeSize);
    });
    const haystack = matchCase ? text : text.toLocaleLowerCase();
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
      matches.push({ from: pos + 1 + at, to: pos + 1 + at + needle.length });
    }
    return false;
  });
  return matches;
}

/** Selects the next (or previous) match after the cursor, wrapping round. */
export function findInEditor(editor: Editor, query: string, options: FindOptions = {}): FindResult {
  const matches = findMatches(editor.state.doc, query, Boolean(options.matchCase));
  if (!matches.length) return NOT_FOUND;
  const { from, to } = editor.state.selection;
  let index: number;
  if (options.backwards) {
    const before = matches.map((match, i) => (match.to <= from && !(match.from === from && match.to === to) ? i : -1)).filter((i) => i >= 0);
    index = before.length ? before[before.length - 1]! : matches.length - 1;
  } else {
    index = matches.findIndex((match) => match.from >= to);
    if (index < 0) index = 0;
  }
  const match = matches[index]!;
  editor.chain().setTextSelection(match).scrollIntoView().run();
  return { found: true, index: index + 1, total: matches.length };
}

/** Replaces the selected match, then selects the next one. */
export function replaceInEditor(editor: Editor, query: string, replacement: string, options: FindOptions = {}): FindResult {
  if (!editor.isEditable || !query) return NOT_FOUND;
  const { from, to } = editor.state.selection;
  const selected = editor.state.doc.textBetween(from, to, "\n");
  const same = options.matchCase ? selected === query : selected.toLocaleLowerCase() === query.toLocaleLowerCase();
  if (same && from !== to) editor.view.dispatch(editor.state.tr.insertText(replacement, from, to));
  return findInEditor(editor, query, { matchCase: options.matchCase });
}

/** Replaces every match in one change; returns how many were replaced. */
export function replaceAllInEditor(editor: Editor, query: string, replacement: string, options: FindOptions = {}): number {
  if (!editor.isEditable || !query) return 0;
  const matches = findMatches(editor.state.doc, query, Boolean(options.matchCase));
  if (!matches.length) return 0;
  const tr = editor.state.tr;
  for (const match of [...matches].reverse()) tr.insertText(replacement, match.from, match.to);
  editor.view.dispatch(tr);
  return matches.length;
}

/** The document's sections in order, with their titles. */
export function listEditorSections(editor: Editor): LiveDocumentSection[] {
  const sections: LiveDocumentSection[] = [];
  editor.state.doc.forEach((node) => {
    if (node.type.name !== "reportSection") return;
    let words = 0;
    const headings: { title: string; level: number }[] = [];
    node.forEach((child, _offset, index) => {
      if (index === 0) return;
      const text = child.textContent.trim();
      if (text) words += text.split(/\s+/).length;
      if (child.type.name === "heading" && text) headings.push({ title: text, level: Number(child.attrs.level) || 3 });
    });
    sections.push({ sectionId: String(node.attrs.sectionId ?? ""), title: node.firstChild?.textContent ?? "", words, headings });
  });
  return sections;
}
