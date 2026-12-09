import { whyDisabled } from "../../components/whyDisabled";
import { useEffect, useState } from "react";
import { api, type LibraryReference, type ReportCommentArea } from "../../api";

// Feature 8: cite sources from the department's reference library and insert a bibliography.

export type CitationStyle = "APA" | "Harvard" | "Chicago";
const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const yearOf = (ref: LibraryReference) => (ref.publication_year ? String(ref.publication_year) : "n.d.");

/** In-text citation: "(Wanjiku, 2024)", or the title when there is no author. */
export const citationText = (ref: LibraryReference) => {
  const lead = ref.author.trim() ? ref.author.split(/[,;]| and /)[0].trim() : `“${ref.title.length > 40 ? `${ref.title.slice(0, 40)}…` : ref.title}”`;
  return `(${lead}, ${yearOf(ref)})`;
};

export const formatReference = (ref: LibraryReference, style: CitationStyle) => {
  const author = ref.author.trim();
  const year = yearOf(ref);
  const title = ref.title.trim();
  const publisher = ref.publisher.trim();
  let text: string;
  if (style === "Harvard") text = `${author ? `${author} ` : `${title} `}(${year})${author ? `, ${title}` : ""}.${publisher ? ` ${publisher}.` : ""}`;
  else if (style === "Chicago") text = `${author ? `${author}. ` : ""}“${title}.”${publisher ? ` ${publisher},` : ""} ${year}.`;
  else text = `${author ? `${author}. ` : ""}(${year}). ${title}.${publisher ? ` ${publisher}.` : ""}`;
  if (ref.identifier.trim()) text += ` ${ref.identifier.trim()}.`;
  const link = /^https?:\/\//i.test(ref.url) ? ` <a href="${escapeHtml(ref.url)}">${escapeHtml(ref.url)}</a>` : "";
  return `${escapeHtml(text)}${link}`;
};

export const bibliographyHtml = (refs: LibraryReference[], style: CitationStyle) =>
  `<h3>References</h3><ol>${refs.map((ref) => `<li>${formatReference(ref, style)}</li>`).join("")}</ol>`;

type Props = {
  area: ReportCommentArea;
  id: string;
  editable: boolean;
  onInsertCitation: (text: string) => boolean;
  onInsertBibliography: (html: string) => boolean;
  onClose: () => void;
};

const emptyForm = { sourceType: "Report", title: "", author: "", publicationYear: "", publisher: "", url: "", identifier: "" };

export default function ReferencesDialog({ area, id, editable, onInsertCitation, onInsertBibliography, onClose }: Props) {
  const [search, setSearch] = useState("");
  const [library, setLibrary] = useState<LibraryReference[]>([]);
  const [cited, setCited] = useState<LibraryReference[]>([]);
  const [style, setStyle] = useState<CitationStyle>(() => (localStorage.getItem("app2-citation-style") as CitationStyle) || "APA");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { void api.reportCitations(area, id).then(setCited).catch(() => setCited([])); }, [area, id]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void api.referenceLibrary(search).then(setLibrary).catch(() => setLibrary([])); }, 200);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => { localStorage.setItem("app2-citation-style", style); }, [style]);

  const cite = async (ref: LibraryReference) => {
    if (!editable) return;
    setBusy(true);
    try {
      const inserted = onInsertCitation(citationText(ref));
      setCited(await api.citeReference(area, id, ref.id));
      setMessage(inserted ? `Cited ${citationText(ref)} at the cursor.` : "Recorded as cited. Click in the report where the citation should go, then press Cite again to insert it.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "The citation could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  const addReference = async () => {
    setBusy(true);
    try {
      const created = await api.addReference({
        sourceType: form.sourceType, title: form.title.trim(), author: form.author.trim(),
        publicationYear: form.publicationYear ? Number(form.publicationYear) : null,
        publisher: form.publisher.trim(), url: form.url.trim(), identifier: form.identifier.trim(), notes: "",
      });
      setLibrary((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setAdding(false);
      setForm(emptyForm);
      setMessage(created.duplicate ? "That source is already in the library; it is listed first." : "Source added to the library.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "The source could not be added.");
    } finally {
      setBusy(false);
    }
  };
  const set = (key: keyof typeof emptyForm) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));

  return (
    <div className="rec-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="rec-dialog references-dialog" role="dialog" aria-modal="true" aria-labelledby="references-title">
        <header>
          <div><small>Reference library</small><h3 id="references-title">Cite a source</h3></div>
          <button type="button" className="rec-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="references-body">
          <div className="references-library">
            <div className="references-search">
              <input type="search" aria-label="Search the reference library" placeholder="Search title, author or publisher" value={search} onChange={(event) => setSearch(event.target.value)} />
              <button type="button" onClick={() => setAdding((value) => !value)}>{adding ? "Cancel" : "New source"}</button>
            </div>
            {adding && (
              <form className="rec-form references-new" onSubmit={(event) => { event.preventDefault(); if (form.title.trim().length >= 2) void addReference(); }}>
                <div className="rec-form-row">
                  <label>Type<select value={form.sourceType} onChange={set("sourceType")}>{["Report", "Article", "Book", "Legislation", "Policy", "Website", "Dataset", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label>
                  <label>Year<input type="number" min={1800} max={2100} value={form.publicationYear} onChange={set("publicationYear")} /></label>
                </div>
                <label>Title<input value={form.title} maxLength={400} onChange={set("title")} required /></label>
                <label>Author or organisation<input value={form.author} maxLength={300} placeholder="e.g. Kenya National Bureau of Statistics" onChange={set("author")} /></label>
                <label>Publisher<input value={form.publisher} maxLength={300} onChange={set("publisher")} /></label>
                <div className="rec-form-row">
                  <label>Link<input value={form.url} maxLength={600} placeholder="https://" onChange={set("url")} /></label>
                  <label>Reference no. / ISBN<input value={form.identifier} maxLength={200} onChange={set("identifier")} /></label>
                </div>
                <footer><button title={whyDisabled(busy || form.title.trim().length < 2, [busy, "Please wait: the last action is still finishing."], [form.title.trim().length < 2, "Enter a title of at least 2 characters."])} type="submit" className="rec-primary" disabled={busy || form.title.trim().length < 2}>Add to library</button></footer>
              </form>
            )}
            <ul className="references-list">
              {library.length === 0 && <li className="references-empty">{search ? "No sources match. Add it with “New source”." : "The library is empty. Add the first source with “New source”."}</li>}
              {library.map((ref) => (
                <li key={ref.id}>
                  <div>
                    <strong>{ref.title}</strong>
                    <span>{[ref.author, ref.publication_year, ref.publisher].filter(Boolean).join(" · ") || ref.source_type}</span>
                  </div>
                  <button title={whyDisabled(busy || !editable, [busy, "Please wait: the last action is still finishing."], [!editable, "This report is read-only."])} type="button" className="rec-primary" disabled={busy || !editable} onMouseDown={(event) => event.preventDefault()} onClick={() => void cite(ref)}>Cite</button>
                </li>
              ))}
            </ul>
          </div>
          <aside className="references-cited">
            <h4>Cited in this report ({cited.length})</h4>
            {cited.length === 0 ? <p>Nothing cited yet.</p> : (
              <ol>{cited.map((ref) => (
                <li key={ref.id}>
                  <span dangerouslySetInnerHTML={{ __html: formatReference(ref, style) }} />
                  {editable && <button type="button" aria-label={`Remove ${ref.title} from this report's citations`} onClick={() => void api.uncite(area, id, ref.id).then(setCited)}>Remove</button>}
                </li>
              ))}</ol>
            )}
            <label className="references-style">Style
              <select value={style} onChange={(event) => setStyle(event.target.value as CitationStyle)}><option>APA</option><option>Harvard</option><option>Chicago</option></select>
            </label>
            <button title={whyDisabled(!editable || !cited.length, [!editable, "This report is read-only."], [!cited.length, "Cite at least one source first."])} type="button" className="rec-primary" disabled={!editable || !cited.length} onMouseDown={(event) => event.preventDefault()}
              onClick={() => setMessage(onInsertBibliography(bibliographyHtml(cited, style)) ? "Bibliography inserted at the cursor." : "Click in the report where the bibliography should go, then try again.")}>
              Insert bibliography
            </button>
          </aside>
        </div>
        {message && <p className="references-message" role="status">{message}</p>}
      </section>
    </div>
  );
}
