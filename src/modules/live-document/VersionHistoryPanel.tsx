import { whyDisabled } from "../../components/whyDisabled";
// Saved versions of a live report: list, read-only preview, "Save a version" (any editor) and
// "Restore" (report owner or manager, not locked). Restoring keeps the text it replaces as a
// version first, then applies the saved content in the editor as one change everyone sees.
import { useCallback, useEffect, useId, useState, type RefObject } from "react";
import type { JSONContent } from "@tiptap/core";
import { LIVE_STATUS } from "./ConnectionStatus";
import type { LiveDocumentEditorHandle } from "./LiveDocumentEditor";
import { fetchSnapshot, fetchSnapshots, restoreSnapshot, saveVersion, type SnapshotSummary } from "./liveDocumentApi";

const REASONS: Record<string, string> = {
  manual: "Saved version",
  submit: "Submitted for review",
  approve: "Approved",
  periodic: "Automatic copy",
  template_change: "Before a template change",
  restore: "Before a restore",
};

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const when = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date);
};
const describe = (snapshot: SnapshotSummary) =>
  [`Version ${snapshot.number}`, REASONS[snapshot.reason] ?? snapshot.reason, snapshot.createdByName ?? "REDESY", when(snapshot.createdAt)]
    .filter(Boolean)
    .join(" · ");

const notSavedMessage = "Wait until the report shows Saved, then try again.";
const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

type Props = {
  documentId: string;
  token: string;
  editorRef: RefObject<LiveDocumentEditorHandle | null>;
  /** Report owner or authorised manager, and the report is not locked. */
  canRestore: boolean;
  /** Anyone who may edit the report (defaults to canRestore). */
  canSave?: boolean;
  /** A version was restored: the document may have its earlier template back. */
  onRestored?: () => void;
};

export default function VersionHistoryPanel({ documentId, token, editorRef, canRestore, canSave = canRestore, onRestored }: Props) {
  const headingId = useId();
  const [snapshots, setSnapshots] = useState<SnapshotSummary[] | null>(null);
  const [selected, setSelected] = useState<SnapshotSummary | null>(null);
  const [preview, setPreview] = useState<{ id: string; html: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSnapshots(await fetchSnapshots(documentId, token));
    } catch (caught) {
      setError(errorText(caught, "The versions could not be loaded."));
    }
  }, [documentId, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const select = async (snapshot: SnapshotSummary) => {
    setSelected(snapshot);
    setConfirming(false);
    setError(null);
    setPreview(null);
    try {
      const { html } = await fetchSnapshot(documentId, token, snapshot.id);
      setPreview({ id: snapshot.id, html });
    } catch (caught) {
      setError(errorText(caught, "This version could not be opened."));
    }
  };

  const save = async () => {
    if (editorRef.current?.getStatus() !== LIVE_STATUS.saved) return setError(notSavedMessage);
    setBusy(true);
    setError(null);
    try {
      await saveVersion(documentId, token);
      await load();
    } catch (caught) {
      setError(errorText(caught, "The version could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (snapshot: SnapshotSummary) => {
    const editor = editorRef.current;
    if (!editor || editor.getStatus() !== LIVE_STATUS.saved) return setError(notSavedMessage);
    setBusy(true);
    setError(null);
    try {
      const { contentJson } = await restoreSnapshot(documentId, token, snapshot.id);
      if (!editor.applyDocument(contentJson as JSONContent, "restore")) throw new Error("The report is no longer editable.");
      setConfirming(false);
      onRestored?.();
      await load();
    } catch (caught) {
      setError(errorText(caught, "The version could not be restored."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="live-document__history" aria-labelledby={headingId}>
      <header className="live-document__history-head">
        <h3 id={headingId}>Version history</h3>
        <div>
          <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" onClick={() => void load()} disabled={busy}>
            Refresh
          </button>
          {canSave && (
            <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" className="primary" onClick={() => void save()} disabled={busy}>
              Save a version
            </button>
          )}
        </div>
      </header>
      {error && <p className="live-document__notice" role="alert">{error}</p>}
      {snapshots === null ? (
        <p className="live-document__hint">Loading versions…</p>
      ) : snapshots.length === 0 ? (
        <p className="live-document__hint">No versions yet.</p>
      ) : (
        <ul className="live-document__versions">
          {snapshots.map((snapshot) => (
            <li key={snapshot.id}>
              <button type="button" aria-pressed={selected?.id === snapshot.id} onClick={() => void select(snapshot)}>
                {describe(snapshot)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <section className="live-document__version-preview" aria-label={`Version ${selected.number} preview`}>
          {canRestore && (
            <div className="live-document__version-actions">
              {confirming ? (
                <>
                  <span>The current text is kept as a version first.</span>
                  <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" onClick={() => setConfirming(false)} disabled={busy}>
                    Cancel
                  </button>
                  <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" className="primary" onClick={() => void restore(selected)} disabled={busy}>
                    {`Yes, restore version ${selected.number}`}
                  </button>
                </>
              ) : (
                <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" onClick={() => setConfirming(true)} disabled={busy}>
                  {`Restore version ${selected.number}`}
                </button>
              )}
            </div>
          )}
          {preview?.id === selected.id ? (
            // Server-rendered from the schema and sanitised (render.js), as reviewers see it.
            <div className="live-document__version-html" dangerouslySetInnerHTML={{ __html: preview.html }} />
          ) : (
            <p className="live-document__hint">Opening version {selected.number}…</p>
          )}
        </section>
      )}
    </section>
  );
}
