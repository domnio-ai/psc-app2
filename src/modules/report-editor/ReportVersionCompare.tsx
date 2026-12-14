import { useEffect, useMemo, useState } from "react";
import { api, type ReportVersionArea, type ReportVersionSet } from "../../api";

// Feature 4: compare two saved versions of a report (or a version with the current draft).
// Paragraphs are compared first, then words inside changed paragraphs, so long reports stay fast.

type Part = { kind: "same" | "added" | "removed"; text: string };
type SectionDiff = { title: string; parts: Part[][]; added: number; removed: number; changed: boolean };

const htmlToParagraphs = (html: string) => {
  const doc = new DOMParser().parseFromString(`<body>${html || ""}</body>`, "text/html");
  const blocks = Array.from(doc.body.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre"))
    .filter((el) => !el.querySelector("p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre"));
  const texts = (blocks.length ? blocks.map((el) => el.textContent || "") : [doc.body.textContent || ""])
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return texts;
};

// Longest common subsequence over tokens; returns the edit script.
function lcsDiff<T>(a: T[], b: T[], same: (x: T, y: T) => boolean) {
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = same(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const script: { kind: "same" | "added" | "removed"; a?: T; b?: T }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(a[i], b[j])) { script.push({ kind: "same", a: a[i], b: b[j] }); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { script.push({ kind: "removed", a: a[i] }); i += 1; }
    else { script.push({ kind: "added", b: b[j] }); j += 1; }
  }
  while (i < n) script.push({ kind: "removed", a: a[i++] });
  while (j < m) script.push({ kind: "added", b: b[j++] });
  return script;
}

const words = (text: string) => text.split(/(\s+)/).filter((token) => token !== "");
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

function diffParagraphs(before: string[], after: string[]) {
  const script = lcsDiff(before, after, (x, y) => x === y);
  const rows: Part[][] = [];
  let added = 0;
  let removed = 0;
  for (let k = 0; k < script.length; k += 1) {
    const step = script[k];
    const next = script[k + 1];
    if (step.kind === "same") { rows.push([{ kind: "same", text: step.a as string }]); continue; }
    // A removed paragraph followed by an added one is an edit: show the word changes inside it.
    if (step.kind === "removed" && next?.kind === "added") {
      const a = words(step.a as string);
      const b = words(next.b as string);
      const inner = a.length * b.length <= 250000 ? lcsDiff(a, b, (x, y) => x === y) : [];
      const kept = inner.filter((piece) => piece.kind === "same" && String(piece.a).trim()).length;
      const longest = Math.max(countWords(step.a as string), countWords(next.b as string), 1);
      // Mark words only when the paragraphs are mostly the same; otherwise a rewrite reads
      // better as one removed paragraph and one added paragraph.
      if (inner.length && kept / longest >= 0.5) {
        const row: Part[] = [];
        for (const piece of inner) {
          const text = (piece.kind === "added" ? piece.b : piece.a) as string;
          if (piece.kind === "added") added += countWords(text);
          if (piece.kind === "removed") removed += countWords(text);
          const last = row[row.length - 1];
          if (last && last.kind === piece.kind) last.text += text; else row.push({ kind: piece.kind, text });
        }
        rows.push(row);
        k += 1;
        continue;
      }
    }
    const text = (step.kind === "added" ? step.b : step.a) as string;
    if (step.kind === "added") added += countWords(text); else removed += countWords(text);
    rows.push([{ kind: step.kind, text }]);
  }
  return { rows, added, removed };
}

type Props = { area: ReportVersionArea; id: string; onClose: () => void };
const CURRENT = "current";

export default function ReportVersionCompare({ area, id, onClose }: Props) {
  const [data, setData] = useState<ReportVersionSet | null>(null);
  const [error, setError] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState(CURRENT);
  const [showUnchanged, setShowUnchanged] = useState(false);

  useEffect(() => {
    void api.reportVersions(area, id)
      .then((result) => { setData(result); setFromId(result.versions[0]?.id || ""); })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Versions could not be loaded."));
  }, [area, id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const options = useMemo(() => [
    { id: CURRENT, label: "Current draft" },
    ...(data?.versions || []).map((version) => ({ id: version.id, label: `Version ${version.number} · ${version.status} · ${stamp(version.createdAt)}${version.createdByName ? ` · ${version.createdByName}` : ""}` })),
  ], [data]);
  const pick = (choice: string) => (choice === CURRENT ? data?.current.sections : data?.versions.find((v) => v.id === choice)?.sections) || [];

  const diffs: SectionDiff[] = useMemo(() => {
    if (!data || !fromId) return [];
    const before = pick(fromId);
    const after = pick(toId);
    const titles = [...after.map((s) => s.title), ...before.map((s) => s.title).filter((t) => !after.some((s) => s.title === t))];
    return titles.map((title) => {
      const a = before.find((s) => s.title === title)?.html || "";
      const b = after.find((s) => s.title === title)?.html || "";
      const { rows, added, removed } = diffParagraphs(htmlToParagraphs(a), htmlToParagraphs(b));
      return { title, parts: rows, added, removed, changed: added > 0 || removed > 0 };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, fromId, toId]);
  const changed = diffs.filter((d) => d.changed);
  const totals = diffs.reduce((sum, d) => ({ added: sum.added + d.added, removed: sum.removed + d.removed }), { added: 0, removed: 0 });

  return (
    <div className="version-compare-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="version-compare" role="dialog" aria-modal="true" aria-labelledby="version-compare-title">
        <header>
          <div>
            <small>Compare versions</small>
            <h3 id="version-compare-title">{data?.title || "Report"}</h3>
          </div>
          <button type="button" className="version-compare-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        {error && <p className="report-error" role="alert">{error}</p>}
        {!data && !error && <p className="version-compare-empty">Loading versions…</p>}
        {data && !data.versions.length && (
          <div className="version-compare-empty">
            <strong>No saved versions yet.</strong>
            <span>A version is kept each time this report is submitted for review. Once there is one, you can see exactly what changed since then.</span>
          </div>
        )}
        {data && data.versions.length > 0 && (
          <>
            <div className="version-compare-pickers">
              <label>From<select value={fromId} onChange={(event) => setFromId(event.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
              <span aria-hidden="true">→</span>
              <label>To<select value={toId} onChange={(event) => setToId(event.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
            </div>
            <p className="version-compare-summary" role="status">
              {fromId === toId ? "Choose two different versions." : changed.length
                ? <><strong>{changed.length}</strong> of {diffs.length} sections changed · <ins>{totals.added} words added</ins> · <del>{totals.removed} words removed</del></>
                : "No differences between these versions."}
            </p>
            <div className="version-compare-body">
              {diffs.filter((d) => d.changed || showUnchanged).map((d) => (
                <article key={d.title} className={d.changed ? "changed" : "unchanged"}>
                  <h4>{d.title}<span>{d.changed ? `+${d.added} / −${d.removed}` : "No changes"}</span></h4>
                  {d.parts.length ? d.parts.map((row, index) => (
                    <p key={index} className={row.length === 1 && row[0].kind !== "same" ? `whole-${row[0].kind}` : undefined}>
                      {row.map((part, partIndex) => part.kind === "same" ? <span key={partIndex}>{part.text}</span>
                        : part.kind === "added" ? <ins key={partIndex}>{part.text}</ins> : <del key={partIndex}>{part.text}</del>)}
                    </p>
                  )) : <p className="version-compare-blank">Empty in both versions.</p>}
                </article>
              ))}
              {diffs.length > changed.length && (
                <button type="button" className="version-compare-toggle" onClick={() => setShowUnchanged((v) => !v)}>
                  {showUnchanged ? "Hide unchanged sections" : `Show ${diffs.length - changed.length} unchanged sections`}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
