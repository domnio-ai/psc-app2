import { whyDisabled } from "../../components/whyDisabled";
// Changing a live report's template: a preview of where each current section goes (preset by
// proposeTemplateMapping, editable per row), then one change applied in the editor. Text that
// goes nowhere lands in a final "Not placed" section, so nothing is ever dropped. The server
// keeps a snapshot first; "Undo" restores it, which puts the previous template back too.
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import type { JSONContent } from "@tiptap/core";
import {
  NOT_PLACED_TITLE,
  applyTemplateMapping,
  proposeTemplateMapping,
  type MappingRow,
} from "@live-schema/template-mapping.js";
import { LIVE_STATUS } from "./ConnectionStatus";
import type { LiveDocumentEditorHandle } from "./LiveDocumentEditor";
import { changeDocumentTemplate, restoreSnapshot, type ReportTemplate } from "./liveDocumentApi";

type CurrentSection = { sectionId: string; title: string; templateKey: string | null; words: number };

const textOf = (node: JSONContent): string => (node.text ?? "") + " " + (node.content ?? []).map(textOf).join(" ");
const countWords = (value: string) => value.split(/\s+/).filter(Boolean).length;
const wordLabel = (count: number) => `${count} ${count === 1 ? "word" : "words"}`;

/** The document's sections, with the words in each (its title not counted). */
const currentSections = (json: JSONContent): CurrentSection[] =>
  (json.content ?? [])
    .filter((node) => node.type === "reportSection")
    .map((node) => {
      const [title, ...body] = node.content ?? [];
      return {
        sectionId: String(node.attrs?.sectionId ?? ""),
        title: title ? textOf(title).replace(/\s+/g, " ").trim() : "",
        templateKey: (node.attrs?.templateKey as string | null | undefined) ?? null,
        words: countWords(body.map(textOf).join(" ")),
      };
    });

const notSavedMessage = "Wait until the report shows Saved, then try again: changes not yet on the server would not be in the undo copy.";
const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

type Props = {
  documentId: string;
  token: string;
  templates: ReportTemplate[];
  /** The document's template now (DocumentView.templateId), left out of the choices. */
  currentTemplateId: string | null;
  editorRef: RefObject<LiveDocumentEditorHandle | null>;
  /** Opens with this template already chosen (the workspace's Templates tab). */
  initialTemplateId?: string;
  /** The flow is over: cancelled, or the change made and its Undo notice closed or used. */
  onDone: (result: { changed: boolean; undone: boolean }) => void;
  /** The template was changed on the server: refresh what shows it. */
  onChanged?: () => void;
};

export default function TemplateChangeDialog({ documentId, token, templates, currentTemplateId, editorRef, initialTemplateId, onDone, onChanged }: Props) {
  const titleId = useId();
  const templateSelectId = useId();
  const choices = useMemo(() => templates.filter((template) => template.id !== currentTemplateId), [templates, currentTemplateId]);
  const [templateId, setTemplateId] = useState("");
  const [sections, setSections] = useState<CurrentSection[]>([]);
  const [mapping, setMapping] = useState<MappingRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<{ snapshotId: string } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const target = templates.find((template) => template.id === templateId) ?? null;

  useEffect(() => {
    if (!changed) dialogRef.current?.querySelector<HTMLElement>("select, button")?.focus();
  }, [changed]);

  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    setError(null);
    const chosen = templates.find((template) => template.id === id);
    const editor = editorRef.current;
    if (!chosen || !editor) {
      setSections([]);
      setMapping([]);
      return;
    }
    const current = currentSections(editor.getDocument());
    setSections(current);
    setMapping(proposeTemplateMapping(current, chosen.sections));
  };

  useEffect(() => {
    if (initialTemplateId) chooseTemplate(initialTemplateId);
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const placeRow = (sectionId: string, targetKey: string) =>
    setMapping((rows) => rows.map((row) => (row.sectionId === sectionId ? { ...row, targetKey: targetKey || null } : row)));

  const confirm = async () => {
    const editor = editorRef.current;
    if (!editor || !target) return;
    if (editor.getStatus() !== LIVE_STATUS.saved) return setError(notSavedMessage);
    setBusy(true);
    setError(null);
    try {
      const { snapshotId, templateSections } = await changeDocumentTemplate(documentId, token, target.id);
      // Mapped from the document as it is now: anything a collaborator added since the preview
      // that is in no row goes to "Not placed".
      const next = applyTemplateMapping(editor.getDocument(), mapping, templateSections);
      if (!editor.applyDocument(next, "template")) throw new Error("The report could not be changed: it is no longer editable.");
      setChanged({ snapshotId });
      onChanged?.();
    } catch (caught) {
      setError(errorText(caught, "The template could not be changed."));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    const editor = editorRef.current;
    if (!editor || !changed) return;
    if (editor.getStatus() !== LIVE_STATUS.saved) return setError(notSavedMessage);
    setBusy(true);
    setError(null);
    try {
      const { contentJson } = await restoreSnapshot(documentId, token, changed.snapshotId);
      if (!editor.applyDocument(contentJson as JSONContent, "restore")) throw new Error("The report is no longer editable.");
      onDone({ changed: true, undone: true });
    } catch (caught) {
      setError(errorText(caught, "The change could not be undone."));
    } finally {
      setBusy(false);
    }
  };

  if (changed) {
    return (
      <div className="live-document__toast" role="status">
        <span>Template changed.</span>
        <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" onClick={() => void undo()} disabled={busy}>
          Undo
        </button>
        <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" className="live-document__toast-close" aria-label="Close" onClick={() => onDone({ changed: true, undone: false })} disabled={busy}>
          ×
        </button>
        {error && <span className="live-document__toast-error" role="alert">{error}</span>}
      </div>
    );
  }

  // Each key once, and never a section without a key ("" is the Not placed option).
  const targetOptions = target?.sections.filter((section, index, all) => section.key && all.findIndex((other) => other.key === section.key) === index) ?? [];
  const notPlacedWords = mapping.reduce(
    (sum, row) => sum + (row.targetKey ? 0 : sections.find((section) => section.sectionId === row.sectionId)?.words ?? 0),
    0,
  );

  return (
    <div className="modal-backdrop live-document__backdrop" onKeyDown={(event) => event.key === "Escape" && !busy && onDone({ changed: false, undone: false })}>
      <div ref={dialogRef} className="live-document__dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header>
          <div>
            <small>Report</small>
            <h2 id={titleId}>Change template</h2>
          </div>
          <p>Choose where each section goes. Anything you do not place is kept under “{NOT_PLACED_TITLE}” at the end.</p>
        </header>
        <div className="live-document__dialog-body">
          <label htmlFor={templateSelectId} className="live-document__field">
            New template
          </label>
          <select id={templateSelectId} value={templateId} onChange={(event) => chooseTemplate(event.target.value)} disabled={busy}>
            <option value="">Choose a template…</option>
            {choices.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
          {target && (
            <table className="live-document__mapping">
              <thead>
                <tr>
                  <th scope="col">Current section</th>
                  <th scope="col">Words</th>
                  <th scope="col">Goes to</th>
                </tr>
              </thead>
              <tbody>
                {mapping.map((row) => {
                  const section = sections.find((candidate) => candidate.sectionId === row.sectionId);
                  const title = row.title || "Untitled section";
                  return (
                    <tr key={row.sectionId}>
                      <th scope="row">{title}</th>
                      <td>{wordLabel(section?.words ?? 0)}</td>
                      <td>
                        <select aria-label={`Place “${title}” in`} value={row.targetKey ?? ""} onChange={(event) => placeRow(row.sectionId, event.target.value)} disabled={busy}>
                          {targetOptions.map((option) => (
                            <option key={option.key!} value={option.key!}>
                              {option.title}
                            </option>
                          ))}
                          <option value="">{NOT_PLACED_TITLE}</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {target && notPlacedWords > 0 && (
            <p className="live-document__hint">
              {wordLabel(notPlacedWords)} will go to “{NOT_PLACED_TITLE}”.
            </p>
          )}
          {error && <p className="live-document__notice" role="alert">{error}</p>}
        </div>
        <footer>
          <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" onClick={() => onDone({ changed: false, undone: false })} disabled={busy}>
            Cancel
          </button>
          <button title={whyDisabled(busy || !target, [busy, "Please wait: changing the template."], [!target, "Choose a template first."])} type="button" className="primary" onClick={() => void confirm()} disabled={busy || !target}>
            {busy ? "Changing…" : "Change template"}
          </button>
        </footer>
      </div>
    </div>
  );
}
