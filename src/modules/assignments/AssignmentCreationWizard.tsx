import { useState, type Dispatch, type FormEventHandler, type SetStateAction } from "react";
import type { ApiUser, AssignmentInput } from "../../api";
import WizardShell, { CheckRow } from "../workflow/steps/WizardShell";
import { assignmentWizardMissing } from "./steps/assignmentWizard.ts";

// Creating an internal assignment (spec 2026-12-11, 5.5): Brief → Team → Dates & priority →
// Check your answers → "Create assignment". It submits through the same handler as the editor;
// editing an assignment still uses AssignmentEditorModal.

type Props = {
  notice: string;
  form: AssignmentInput;
  onFormChange: Dispatch<SetStateAction<AssignmentInput>>;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  /** When the draft was last kept (every change is kept), or null before anything is entered. */
  draftSavedAt: string | null;
  onDiscardDraft: () => void;
  saving: boolean;
  users: ApiUser[];
  team: { id: string; name: string; role: string }[];
};

const dateText = (value?: string | null) =>
  value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "";

const timeText = (value: string) =>
  new Date(value).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });

export default function AssignmentCreationWizard({ notice, form, onFormChange, onClose, onSubmit, draftSavedAt, onDiscardDraft, saving, users, team }: Props) {
  const [step, setStep] = useState(0);
  const patch = (value: Partial<AssignmentInput>) => onFormChange((current) => ({ ...current, ...value }));
  const missing = assignmentWizardMissing(form);
  const people = team.filter((member) => member.role !== "System Admin" && users.find((user) => user.id === member.id)?.active !== false);
  const nameOf = (id?: string | null) => people.find((member) => member.id === id)?.name || "";
  const contributors = form.memberIds.filter((id) => id !== form.leadId);

  const steps = [
    { title: "Brief", detail: "What the assignment is for and what it must produce", missing: missing[0] },
    { title: "Team", detail: "One accountable lead; contributors are optional", missing: missing[1] },
    { title: "Dates & priority", detail: "Division, timeline and priority", missing: missing[2] },
    { title: "Check your answers", detail: "Confirm before creating the assignment", missing: missing[3] },
  ];

  return (
    <WizardShell
      id="assignment-wizard"
      eyebrow="REDESY ASSIGNMENTS"
      title="Create an assignment"
      intro="Write the brief, appoint the team and set the timeline."
      steps={steps}
      step={step}
      onStep={setStep}
      onClose={onClose}
      onSubmit={onSubmit}
      notice={notice}
      status={
        <div className="wizard-draft-status" role="status">
          <span>
            {draftSavedAt
              ? `Draft saved at ${timeText(draftSavedAt)}. You can close this and continue later from Assignments.`
              : "Your entries are saved as a draft as you type."}
          </span>
          {draftSavedAt && (
            <>
              <button type="button" onClick={onClose}>Save draft and close</button>
              <button type="button" className="danger" onClick={onDiscardDraft}>Discard draft</button>
            </>
          )}
        </div>
      }
      finishLabel="Create assignment"
      busy={saving}
      busyLabel="Creating assignment..."
      help={<><strong>What happens next?</strong><p>The assignment opens on its next step. Tasks are optional: without them, the lead reports directly.</p></>}
    >
      {step === 0 && (
        <>
          <label>Title<input value={form.title} onChange={(e) => patch({ title: e.target.value })} autoFocus /></label>
          <label>Brief<textarea value={form.description} onChange={(e) => patch({ description: e.target.value })} placeholder="Explain the background, mandate and reason for the assignment." /></label>
          <label>Objective<textarea value={form.objective} onChange={(e) => patch({ objective: e.target.value })} placeholder="State the specific result this assignment must achieve." /></label>
          <label>Scope <small>(optional)</small><textarea value={form.scope} onChange={(e) => patch({ scope: e.target.value })} placeholder="What is included, excluded and the area covered." /></label>
          <label>Instructions <small>(optional)</small><textarea value={form.instructions} onChange={(e) => patch({ instructions: e.target.value })} placeholder="Standards, evidence requirements and constraints." /></label>
          <label>Expected output<input value={form.expectedOutput} onChange={(e) => patch({ expectedOutput: e.target.value })} /></label>
        </>
      )}
      {step === 1 && (
        <>
          <label>
            Assignment lead
            <select
              value={form.leadId || ""}
              onChange={(e) => {
                const leadId = e.target.value || null;
                patch({ leadId, memberIds: leadId && !form.memberIds.includes(leadId) ? [leadId, ...form.memberIds] : form.memberIds });
              }}
            >
              <option value="">Select the accountable lead</option>
              {people.map((member) => <option key={member.id} value={member.id}>{member.name} — {member.role}</option>)}
            </select>
          </label>
          <fieldset className="research-team-picker">
            <legend>Contributors <small>(optional)</small></legend>
            {people.filter((member) => member.id !== form.leadId).map((member) => (
              <label key={member.id}>
                <input
                  type="checkbox"
                  checked={form.memberIds.includes(member.id)}
                  onChange={(e) => patch({ memberIds: e.target.checked ? [...form.memberIds, member.id] : form.memberIds.filter((id) => id !== member.id) })}
                />
                {member.name} <small>{member.role}</small>
              </label>
            ))}
          </fieldset>
        </>
      )}
      {step === 2 && (
        <div className="research-wizard-two">
          <label>Division<input value={form.division} onChange={(e) => patch({ division: e.target.value })} /></label>
          <label>Priority
            <select value={form.priority} onChange={(e) => patch({ priority: e.target.value })}>
              <option>Low</option><option>Normal</option><option>High</option><option>Critical</option>
            </select>
          </label>
          <label>Start date<input type="date" value={form.startDate || ""} onChange={(e) => patch({ startDate: e.target.value || null })} /></label>
          <label>Due date<input type="date" min={form.startDate || undefined} value={form.dueDate || ""} onChange={(e) => patch({ dueDate: e.target.value || null })} /></label>
        </div>
      )}
      {step === 3 && (
        <dl className="wizard-check">
          <CheckRow label="Title" value={form.title} onChange={() => setStep(0)} />
          <CheckRow label="Objective" value={form.objective} onChange={() => setStep(0)} />
          <CheckRow label="Expected output" value={form.expectedOutput} onChange={() => setStep(0)} />
          <CheckRow label="Lead" value={nameOf(form.leadId)} onChange={() => setStep(1)} />
          <CheckRow label="Contributors" value={contributors.map(nameOf).filter(Boolean).join(", ") || "None"} onChange={() => setStep(1)} />
          <CheckRow label="Division" value={form.division} onChange={() => setStep(2)} />
          <CheckRow label="Dates" value={`${dateText(form.startDate)} – ${dateText(form.dueDate)}`} onChange={() => setStep(2)} />
          <CheckRow label="Priority" value={form.priority} onChange={() => setStep(2)} />
        </dl>
      )}
    </WizardShell>
  );
}
