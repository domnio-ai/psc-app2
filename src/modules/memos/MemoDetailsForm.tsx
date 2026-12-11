// The memo's header fields and its ordered approval chain, as a form (new memo, or a draft's details).
import { whyDisabled } from "../../components/whyDisabled";
import { useState } from "react";
import { MEMO_CLASSIFICATIONS, MEMO_MAX_APPROVERS, type ApproverOption, type MemoInput } from "./memoApi";

type Props = {
  value: MemoInput;
  options: ApproverOption[];
  busy?: boolean;
  submitLabel: string;
  onSubmit: (value: MemoInput) => void | Promise<void>;
  onCancel?: () => void;
};

export default function MemoDetailsForm({ value, options, busy, submitLabel, onSubmit, onCancel }: Props) {
  const [draft, setDraft] = useState<MemoInput>(value);
  const [adding, setAdding] = useState("");
  const set = <K extends keyof MemoInput>(key: K, next: MemoInput[K]) => setDraft((current) => ({ ...current, [key]: next }));
  const nameOf = (userId: string) => {
    const option = options.find((item) => item.id === userId);
    return option ? `${option.name} — ${option.role}` : "Unknown user";
  };
  const move = (index: number, by: number) => {
    const next = [...draft.approverIds];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    set("approverIds", next);
  };
  const available = options.filter((option) => !draft.approverIds.includes(option.id));

  return (
    <form
      className="memo-details-form"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(draft);
      }}
    >
      <label>
        <span>Subject</span>
        <input required minLength={3} maxLength={300} value={draft.subject} onChange={(event) => set("subject", event.target.value)} />
      </label>
      <label>
        <span>To</span>
        <input maxLength={500} value={draft.to} placeholder="For example: The Secretary/CEO" onChange={(event) => set("to", event.target.value)} />
      </label>
      <label>
        <span>
          Cc <em>(optional)</em>
        </span>
        <input maxLength={500} value={draft.cc} onChange={(event) => set("cc", event.target.value)} />
      </label>
      <label>
        <span>Classification</span>
        <select value={draft.classification} onChange={(event) => set("classification", event.target.value as MemoInput["classification"])}>
          {MEMO_CLASSIFICATIONS.map((item) => (
            <option key={item} value={item}>
              {item.charAt(0) + item.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>Approvers, in order (through)</legend>
        {draft.approverIds.length === 0 && <p className="memo-hint">Add at least one approver before submitting.</p>}
        <ol>
          {draft.approverIds.map((approverId, index) => (
            <li key={approverId}>
              <span>{nameOf(approverId)}</span>
              <button type="button" aria-label={`Move ${nameOf(approverId)} up`} disabled={index === 0} title={whyDisabled(index === 0, [true, "Already first in the approval order."])} onClick={() => move(index, -1)}>
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${nameOf(approverId)} down`}
                disabled={index === draft.approverIds.length - 1}
                title={whyDisabled(index === draft.approverIds.length - 1, [true, "Already last in the approval order."])}
                onClick={() => move(index, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label={`Remove ${nameOf(approverId)}`}
                onClick={() => set("approverIds", draft.approverIds.filter((item) => item !== approverId))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
        {draft.approverIds.length < MEMO_MAX_APPROVERS && (
          <div className="memo-add-approver">
            <select aria-label="Add an approver" value={adding} onChange={(event) => setAdding(event.target.value)}>
              <option value="">Choose an approver…</option>
              {available.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} — {option.role}
                  {option.division ? `, ${option.division}` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!adding}
              title={whyDisabled(!adding, [true, "Choose an approver to add first."])}
              onClick={() => {
                set("approverIds", [...draft.approverIds, adding]);
                setAdding("");
              }}
            >
              Add approver
            </button>
          </div>
        )}
      </fieldset>
      <div className="memo-form-actions">
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel} disabled={busy} title={whyDisabled(busy, [busy, "Please wait: the memo details are being saved."])}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={busy || draft.subject.trim().length < 3} title={whyDisabled(busy || draft.subject.trim().length < 3, [busy, "Please wait: the memo details are being saved."], [draft.subject.trim().length < 3, "Write a subject of at least 3 characters."])}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
