import { useEffect, useMemo, useState } from "react";
import { api, type DocumentTemplate, type TemplateStyle } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import { showActionToast } from "../../components/actionToast";
import { FONT_FAMILIES, TEXT_COLOURS } from "@live-schema/text-style.js";
import "./template-manager.css";

type Context = "Assignment" | "Research";
type Draft = { name: string; description: string; sections: { key: string | null; title: string }[]; style: TemplateStyle };

const WORKFLOW_TEMPLATES = new Set(["assignment-final-report", "task-standard-report"]);
const fontCss = (name?: string) => FONT_FAMILIES.find((font) => font.name === name)?.css;

const draftOf = (template: DocumentTemplate): Draft => ({
  name: template.name,
  description: template.description || "",
  sections: template.sections.map((section) => ({ key: section.key, title: section.title })),
  style: { ...(template.style || {}) },
});

/** Report templates for Directorate administrators: sections, body font and colours, with a preview. */
export default function TemplateManager({ token }: { token: string }) {
  const [context, setContext] = useState<Context>("Assignment");
  const [templates, setTemplates] = useState<DocumentTemplate[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setError("");
    api.documentTemplates(token, context)
      .then((rows) => {
        if (!live) return;
        setTemplates(rows);
        setSelectedId((current) => (rows.some((row) => row.id === current) ? current : rows[0]?.id || ""));
      })
      .catch((cause) => live && setError(cause instanceof Error ? cause.message : "Templates could not be loaded."));
    return () => { live = false; };
  }, [token, context]);

  const selected = templates.find((template) => template.id === selectedId) || null;
  useEffect(() => { setDraft(selected ? draftOf(selected) : null); }, [selected]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((template) => !q || `${template.name} ${template.description}`.toLowerCase().includes(q));
  }, [templates, search]);

  const isWorkflow = Boolean(selected && WORKFLOW_TEMPLATES.has(selected.template_key));
  const originalKeys = new Set(selected?.sections.map((section) => section.key) || []);
  const changed = Boolean(selected && draft && JSON.stringify(draftOf(selected)) !== JSON.stringify(draft));
  const blank = draft ? draft.name.trim().length < 3 || draft.sections.some((section) => section.title.trim().length < 2) : true;

  const update = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));
  const setSection = (index: number, title: string) => update({ sections: draft!.sections.map((section, at) => (at === index ? { ...section, title } : section)) });
  const move = (index: number, by: number) => {
    const next = [...draft!.sections];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    update({ sections: next });
  };

  const save = async () => {
    if (!selected || !draft) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api.updateDocumentTemplate(token, selected.id, draft);
      setTemplates((rows) => rows.map((row) => (row.id === saved.id ? { ...row, ...saved } : row)));
      showActionToast(`"${saved.name}" saved. New reports on this template use it from now on.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The template could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const headingColour = draft?.style.headingColour || "#10365F";
  const accentColour = draft?.style.accentColour || "#B8860B";

  return (
    <section className="template-manager" aria-label="Report templates">
      <header className="template-manager-head">
        <div>
          <h2>Report templates</h2>
          <p>Change a template's sections and look. Reports already written keep their text; new reports start from the saved template.</p>
        </div>
        <div className="template-manager-context" role="tablist" aria-label="Template type">
          {(["Assignment", "Research"] as const).map((value) => (
            <button key={value} type="button" role="tab" aria-selected={context === value} className={context === value ? "active" : ""} onClick={() => setContext(value)}>
              {value}
            </button>
          ))}
        </div>
      </header>
      {error && <p className="template-manager-error" role="alert">{error}</p>}
      <div className="template-manager-body">
        <aside className="template-manager-list">
          <input type="search" aria-label="Search templates" placeholder="Search templates" value={search} onChange={(event) => setSearch(event.target.value)} />
          <ul>
            {shown.map((template) => (
              <li key={template.id}>
                <button type="button" className={template.id === selectedId ? "active" : ""} onClick={() => setSelectedId(template.id)}>
                  <strong>{template.name}</strong>
                  <small>{template.sections.length} sections{template.customised ? " · edited" : ""}</small>
                </button>
              </li>
            ))}
            {!shown.length && <li className="template-manager-empty">No template matches.</li>}
          </ul>
        </aside>

        {draft && selected && (
          <div className="template-manager-editor">
            <div className="template-manager-form">
              <label>Name
                <input value={draft.name} onChange={(event) => update({ name: event.target.value })} />
              </label>
              <label>Description
                <textarea rows={2} value={draft.description} onChange={(event) => update({ description: event.target.value })} />
              </label>

              <fieldset>
                <legend>Sections</legend>
                {isWorkflow && <p className="template-manager-note">This template drives a workflow: rename or add sections, but its original sections stay.</p>}
                <ol className="template-manager-sections">
                  {draft.sections.map((section, index) => {
                    const locked = isWorkflow && section.key !== null && originalKeys.has(section.key);
                    return (
                      <li key={`${section.key || "new"}-${index}`}>
                        <span className="template-manager-number">{index + 1}</span>
                        <input aria-label={`Section ${index + 1} title`} value={section.title} onChange={(event) => setSection(index, event.target.value)} />
                        <button type="button" aria-label="Move up" disabled={index === 0} title={whyDisabled(index === 0, [index === 0, "Already the first section."])} onClick={() => move(index, -1)}>↑</button>
                        <button type="button" aria-label="Move down" disabled={index === draft.sections.length - 1} title={whyDisabled(index === draft.sections.length - 1, [index === draft.sections.length - 1, "Already the last section."])} onClick={() => move(index, 1)}>↓</button>
                        <button type="button" aria-label="Remove section" disabled={locked || draft.sections.length === 1} title={whyDisabled(locked || draft.sections.length === 1, [locked, "A workflow section cannot be removed."], [draft.sections.length === 1, "A template needs at least one section."])} onClick={() => update({ sections: draft.sections.filter((_, at) => at !== index) })}>×</button>
                      </li>
                    );
                  })}
                </ol>
                <button type="button" className="template-manager-add" onClick={() => update({ sections: [...draft.sections, { key: null, title: "New section" }] })}>+ Add section</button>
              </fieldset>

              <fieldset>
                <legend>Look</legend>
                <label>Body font
                  <select value={draft.style.fontFamily || ""} onChange={(event) => update({ style: { ...draft.style, fontFamily: event.target.value || undefined } })}>
                    <option value="">Default</option>
                    {FONT_FAMILIES.map((font) => <option key={font.name} value={font.name} style={{ fontFamily: font.css }}>{font.name}</option>)}
                  </select>
                </label>
                <ColourRow label="Heading colour" value={draft.style.headingColour} onChange={(hex) => update({ style: { ...draft.style, headingColour: hex } })} />
                <ColourRow label="Accent colour (rules and section bars)" value={draft.style.accentColour} onChange={(hex) => update({ style: { ...draft.style, accentColour: hex } })} />
              </fieldset>

              <div className="template-manager-actions">
                <button type="button" className="secondary" disabled={!changed || saving} title={whyDisabled(!changed || saving, [saving, "Saving…"], [!changed, "Nothing has changed."])} onClick={() => setDraft(draftOf(selected))}>Undo changes</button>
                <button type="button" className="primary" disabled={!changed || blank || saving} title={whyDisabled(!changed || blank || saving, [saving, "Saving…"], [!changed, "Nothing has changed."], [blank, "Give the template a name and every section a title."])} onClick={() => void save()}>{saving ? "Saving…" : "Save template"}</button>
              </div>
            </div>

            <div className="template-manager-preview" aria-label="Preview">
              <p className="template-manager-preview-label">Preview</p>
              <article className="template-page" style={{ fontFamily: fontCss(draft.style.fontFamily) }}>
                <div className="template-page-brand" style={{ borderColor: accentColour }}>
                  <img src="/psc-logo.png" alt="" />
                  <span>PUBLIC SERVICE COMMISSION<br /><small>RESEARCH DEPARTMENT</small></span>
                </div>
                <h3 style={{ color: headingColour }}>{draft.name || "Template name"}</h3>
                {draft.sections.slice(0, 5).map((section, index) => (
                  <section key={`${section.key || "n"}-${index}`}>
                    <h4 style={{ color: headingColour, borderLeftColor: accentColour }}>{section.title || "Untitled section"}</h4>
                    <p>Text written in this section appears in the body font{index === 0 ? ", like this sample sentence." : "."}</p>
                  </section>
                ))}
                {draft.sections.length > 5 && <p className="template-page-more">and {draft.sections.length - 5} more sections</p>}
              </article>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function ColourRow({ label, value, onChange }: { label: string; value?: string; onChange: (hex: string | undefined) => void }) {
  return (
    <div className="template-colour-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        <button type="button" className={`template-colour-default${value ? "" : " active"}`} onClick={() => onChange(undefined)}>Default</button>
        {TEXT_COLOURS.map((colour) => (
          <button
            key={colour.hex}
            type="button"
            className={`template-colour-swatch${value === colour.hex ? " active" : ""}`}
            style={{ background: colour.hex }}
            aria-label={colour.name}
            aria-pressed={value === colour.hex}
            title={colour.name}
            onClick={() => onChange(colour.hex)}
          />
        ))}
      </div>
    </div>
  );
}
