import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/**
 * Google Docs style pages on the editor sheet (.a4-document-page). The sheet's background
 * draws white pages of PAGE_HEIGHT with a grey gap between them (doc-editor-frame.css);
 * this plugin moves any block that would cross a page's bottom margin to the top of the
 * next page, with an empty spacer in front of it. View only: nothing is stored in the
 * document, so exports, collaborators and history are untouched.
 */
export const PAGE_HEIGHT = 1123; // A4: 297mm at 96dpi, on a 210mm (794px) sheet
export const PAGE_GAP = 20;
export const PAGE_MARGIN = 96; // 1in

type Break = { pos: number; height: number };
const key = new PluginKey<DecorationSet>("pageBreaks");

function spacer(height: number) {
  const element = document.createElement("div");
  element.className = "doc-page-break";
  element.setAttribute("aria-hidden", "true");
  element.contentEditable = "false";
  element.style.height = `${height}px`;
  return element;
}

function decorate(state: EditorState, breaks: Break[]) {
  return DecorationSet.create(
    state.doc,
    breaks.map(({ pos, height }) =>
      Decoration.widget(pos, () => spacer(height), { side: -1, key: `page-break-${pos}-${height}`, ignoreSelection: true, height }),
    ),
  );
}

/** Top-level blocks, and the blocks inside each report section, with their positions. */
function blocks(state: EditorState) {
  const found: number[] = [];
  state.doc.forEach((node, offset) => {
    if (node.type.name === "reportSection") node.forEach((_child, inner) => found.push(offset + 1 + inner));
    else found.push(offset);
  });
  return found;
}

function measure(view: EditorView, current: Break[]): { breaks: Break[]; pages: number } | null {
  const sheet = view.dom.closest<HTMLElement>(".a4-document-page");
  if (!sheet) return null;
  const sheetTop = sheet.getBoundingClientRect().top;
  const stride = PAGE_HEIGHT + PAGE_GAP;
  const usable = PAGE_HEIGHT - 2 * PAGE_MARGIN;
  const breaks: Break[] = [];
  let shift = 0;
  let removed = 0;
  let bottom = 0;
  for (const pos of blocks(view.state)) {
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) continue;
    // Where the block would sit with none of the current spacers in front of it.
    removed += current.filter((item) => item.pos === pos).reduce((sum, item) => sum + item.height, 0);
    const rect = dom.getBoundingClientRect();
    const top = rect.top - sheetTop - removed + shift;
    const end = rect.bottom - sheetTop - removed + shift;
    const page = Math.max(0, Math.floor(top / stride));
    const pageContentTop = page * stride + PAGE_MARGIN;
    const pageContentEnd = page * stride + PAGE_HEIGHT - PAGE_MARGIN;
    // A block taller than a page, or already at a page's top, stays where it is.
    if (end > pageContentEnd && rect.height <= usable && top > pageContentTop + 1) {
      const height = Math.round((page + 1) * stride + PAGE_MARGIN - top);
      breaks.push({ pos, height });
      shift += height;
      bottom = end + height;
    } else {
      bottom = end;
    }
  }
  return { breaks, pages: Math.max(1, Math.ceil((bottom + PAGE_MARGIN) / stride)) };
}

const same = (a: Break[], b: Break[]) =>
  a.length === b.length && a.every((item, index) => item.pos === b[index].pos && Math.abs(item.height - b[index].height) <= 1);

export const PageBreaks = Extension.create({
  name: "pageBreaks",
  addProseMirrorPlugins() {
    let breaks: Break[] = [];
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set, _old, state) {
            const next = tr.getMeta(key) as Break[] | undefined;
            if (next) return decorate(state, next);
            return set.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => key.getState(state) },
        view(view) {
          let frame = 0;
          let pages = 0;
          const run = () => {
            frame = 0;
            if (view.isDestroyed) return;
            const result = measure(view, breaks);
            if (!result) return;
            const sheet = view.dom.closest<HTMLElement>(".a4-document-page");
            if (sheet && result.pages !== pages) {
              pages = result.pages;
              sheet.style.minHeight = `${pages * (PAGE_HEIGHT + PAGE_GAP) - PAGE_GAP}px`;
            }
            if (same(result.breaks, breaks)) return;
            breaks = result.breaks;
            view.dispatch(view.state.tr.setMeta(key, breaks).setMeta("addToHistory", false));
          };
          const schedule = () => {
            if (!frame) frame = requestAnimationFrame(run);
          };
          // Images load and widths change without a transaction.
          const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
          resize?.observe(view.dom);
          schedule();
          return {
            update(updated, previous) {
              if (updated.state.doc !== previous.doc) {
                // Positions moved: carry the spacers along until the next measurement.
                const mapped = key.getState(updated.state);
                if (mapped) breaks = mapped.find().map((item) => ({ pos: item.from, height: Number((item.spec as { height?: number }).height) || 0 }));
              }
              schedule();
            },
            destroy() {
              if (frame) cancelAnimationFrame(frame);
              resize?.disconnect();
            },
          };
        },
      }),
    ];
  },
});
