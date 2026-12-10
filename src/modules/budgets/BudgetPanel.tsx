import { whyDisabled } from "../../components/whyDisabled";
import { Fragment, useEffect, useState } from "react";
import { api, type BudgetLine } from "../../api";
import { confirmAction } from "../../components/ConfirmAction";

// Feature 10: planned and actual spending for a research project or an assignment (KES).

const kes = (value: number) => new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", maximumFractionDigits: 0 }).format(value);
const toAmount = (value: string) => {
  const number = Number(String(value).replace(/[,\s]/g, ""));
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : NaN;
};

type Props = { entityType: "assignment" | "research"; entityId: string };
type Draft = { category: string; description: string; planned: string; actual: string };
const blank: Draft = { category: "", description: "", planned: "", actual: "" };

export default function BudgetPanel({ entityType, entityId }: Props) {
  const [lines, setLines] = useState<BudgetLine[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [adding, setAdding] = useState(false);

  const apply = (result: { canEdit: boolean; categories: string[]; lines: BudgetLine[] }) => { setLines(result.lines); setCategories(result.categories); setCanEdit(result.canEdit); };
  useEffect(() => { void api.budget(entityType, entityId).then(apply).catch((reason) => setError(reason instanceof Error ? reason.message : "The budget could not be loaded.")); }, [entityType, entityId]);

  const planned = lines.reduce((sum, line) => sum + line.planned, 0);
  const actual = lines.reduce((sum, line) => sum + line.actual, 0);
  const remaining = planned - actual;
  const spentShare = planned > 0 ? Math.round((actual / planned) * 100) : 0;
  const used = Math.min(100, spentShare);

  const save = async (lineId: string | null) => {
    const plannedAmount = toAmount(draft.planned || "0");
    const actualAmount = toAmount(draft.actual || "0");
    if (draft.category.trim().length < 2) return setError("Choose or type a category.");
    if (Number.isNaN(plannedAmount) || Number.isNaN(actualAmount)) return setError("Amounts must be numbers of shillings, for example 150000.");
    setBusy(true);
    setError("");
    try {
      const body = { category: draft.category.trim(), description: draft.description.trim(), plannedAmount, actualAmount };
      apply(lineId ? await api.updateBudgetLine(entityType, entityId, lineId, body) : await api.addBudgetLine(entityType, entityId, body));
      setEditing(null);
      setAdding(false);
      setDraft(blank);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The budget line could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (line: BudgetLine) => {
    if (!(await confirmAction({ title: "Delete this budget line?", message: `The “${line.category}” line is removed from the budget.`, confirmLabel: "Delete line", tone: "danger" }))) return;
    setBusy(true);
    setError("");
    try { apply(await api.deleteBudgetLine(entityType, entityId, line.id)); } catch (reason) { setError(reason instanceof Error ? reason.message : "The line could not be deleted."); } finally { setBusy(false); }
  };
  const editor = (lineId: string | null) => (
    <tr className="budget-edit-row">
      <td>
        <input list={`budget-categories-${entityId}`} aria-label="Category" placeholder="Category" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
        <datalist id={`budget-categories-${entityId}`}>{categories.map((item) => <option key={item} value={item} />)}</datalist>
        <input aria-label="Description" placeholder="What it is for (optional)" value={draft.description} maxLength={400} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </td>
      <td><input aria-label="Planned amount in shillings" inputMode="decimal" placeholder="0" value={draft.planned} onChange={(event) => setDraft({ ...draft, planned: event.target.value })} /></td>
      <td><input aria-label="Actual spending in shillings" inputMode="decimal" placeholder="0" value={draft.actual} onChange={(event) => setDraft({ ...draft, actual: event.target.value })} /></td>
      <td colSpan={2} className="budget-edit-actions">
        <button type="button" onClick={() => { setEditing(null); setAdding(false); setDraft(blank); }}>Cancel</button>
        <button title={whyDisabled(busy, [busy, "Please wait: saving."])} type="button" className="rec-primary" disabled={busy} onClick={() => void save(lineId)}>Save</button>
      </td>
    </tr>
  );

  return (
    <section className="budget-panel" aria-labelledby={`budget-title-${entityId}`}>
      <header>
        <div>
          <h3 id={`budget-title-${entityId}`}>Budget</h3>
          <p>Planned and actual spending in Kenya shillings. {canEdit ? "Update the actual amounts as money is spent." : "The lead or a manager keeps this up to date."}</p>
        </div>
        {canEdit && !adding && <button type="button" className="rec-primary" onClick={() => { setAdding(true); setEditing(null); setDraft(blank); }}>Add line</button>}
      </header>
      <div className="budget-figures">
        <div><span>Planned</span><strong>{kes(planned)}</strong></div>
        <div><span>Spent</span><strong>{kes(actual)}</strong></div>
        <div className={remaining < 0 ? "over" : undefined}><span>{remaining < 0 ? "Over budget" : "Remaining"}</span><strong>{kes(Math.abs(remaining))}</strong></div>
        <div className="budget-used"><span>{spentShare}% of the plan spent</span><div className="work-plan-meter" role="img" aria-label={`${spentShare}% of the planned budget spent`}><i style={{ width: `${used}%` }} /></div></div>
      </div>
      {error && <p className="report-error" role="alert">{error}</p>}
      {lines.length === 0 && !adding ? <p className="rec-empty">No budget lines yet.{canEdit ? " Add the main cost items for this work." : ""}</p> : (
        <div className="rec-table-wrap">
          <table className="rec-table budget-table">
            <thead><tr><th scope="col">Item</th><th scope="col">Planned</th><th scope="col">Spent</th><th scope="col">Difference</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {lines.map((line) => editing === line.id ? <Fragment key={line.id}>{editor(line.id)}</Fragment> : (
                <tr key={line.id}>
                  <td><strong>{line.category}</strong>{line.description && <small className="rec-sub">{line.description}</small>}</td>
                  <td>{kes(line.planned)}</td>
                  <td>{kes(line.actual)}</td>
                  <td className={line.actual > line.planned ? "budget-over" : undefined}>{line.actual > line.planned ? `${kes(line.actual - line.planned)} over` : kes(line.planned - line.actual)}</td>
                  <td className="budget-row-actions">{canEdit && <>
                    <button type="button" onClick={() => { setEditing(line.id); setAdding(false); setDraft({ category: line.category, description: line.description, planned: String(line.planned), actual: String(line.actual) }); }}>Edit</button>
                    <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])} type="button" disabled={busy} onClick={() => void remove(line)}>Delete</button>
                  </>}</td>
                </tr>
              ))}
              {adding && editor(null)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
