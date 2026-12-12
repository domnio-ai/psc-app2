import type { FormEventHandler, ReactNode } from "react";
import { whyDisabled } from "../../../components/whyDisabled";

// A short creation wizard in the look of ResearchCreationWizard (spec 2026-12-11, 5.5): steps on
// the left, one step's fields at a time, Previous / Continue, and a last "Check your answers"
// step that submits. A step can't be passed while it still lists something missing.

export type WizardStep = { title: string; detail: string; missing: string[] };

type Props = {
  id: string;
  eyebrow: string;
  title: string;
  intro: string;
  steps: WizardStep[];
  step: number;
  onStep: (step: number) => void;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  notice?: string;
  /** Shown under the notice on every step, e.g. the draft status with its actions. */
  status?: ReactNode;
  help?: ReactNode;
  finishLabel: string;
  busy: boolean;
  busyLabel: string;
  children: ReactNode;
};

export default function WizardShell(props: Props) {
  const { steps, step } = props;
  const blockedBefore = (index: number) => steps.slice(0, index).find((item) => item.missing.length > 0);
  const current = steps[step];
  const last = step === steps.length - 1;
  const firstGap = blockedBefore(steps.length);

  return (
    <div className="research-wizard-shell wizard-shell" role="dialog" aria-modal="true" aria-labelledby={`${props.id}-title`}>
      <header className="research-wizard-header">
        <button type="button" onClick={props.onClose}>Back</button>
        <div>
          <p>{props.eyebrow}</p>
          <h1 id={`${props.id}-title`}>{props.title}</h1>
          <span>{props.intro}</span>
        </div>
        <button type="button" aria-label={`Close: ${props.title}`} onClick={props.onClose}>×</button>
      </header>
      <div className="research-wizard-body">
        <aside className="research-wizard-steps">
          {steps.map((item, index) => {
            const blocker = blockedBefore(index);
            return (
              <button
                key={item.title}
                type="button"
                className={index === step ? "active" : index < step ? "complete" : ""}
                aria-current={index === step ? "step" : undefined}
                disabled={Boolean(blocker)}
                title={whyDisabled(Boolean(blocker), [Boolean(blocker), `Finish "${blocker?.title}" first.`])}
                onClick={() => props.onStep(index)}
              >
                <b>{index < step ? "✓" : index + 1}</b>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </span>
              </button>
            );
          })}
          {props.help && <div className="research-wizard-help">{props.help}</div>}
        </aside>
        <form
          className="research-wizard-form"
          noValidate
          onSubmit={(event) => {
            // Enter in a field must not create the record from an earlier step.
            if (!last || firstGap) {
              event.preventDefault();
              if (!last && !current.missing.length) props.onStep(step + 1);
              return;
            }
            props.onSubmit(event);
          }}
        >
          {props.notice && <p className="research-wizard-error" role="alert">{props.notice}</p>}
          {props.status}
          <section aria-label={current.title}>
            <header>
              <small>Step {step + 1} of {steps.length}</small>
              <h2>{current.title}</h2>
              <p>{current.detail}</p>
            </header>
            {props.children}
          </section>
          <footer>
            <button
              type="button"
              disabled={step === 0}
              title={whyDisabled(step === 0, [step === 0, "You are on the first step."])}
              onClick={() => props.onStep(step - 1)}
            >
              Previous
            </button>
            <span className={current.missing.length ? "research-footer-requirement" : ""}>
              {current.missing.length ? `Needs: ${current.missing.join(", ")}` : `Step ${step + 1} of ${steps.length}`}
            </span>
            {last ? (
              // Separate keys: reusing one element while its type turns from "button" to
              // "submit" mid-click would submit the form from the step before the check.
              <button
                key="finish"
                className="primary"
                type="submit"
                disabled={props.busy || Boolean(firstGap)}
                title={whyDisabled(props.busy || Boolean(firstGap), [props.busy, "Please wait: saving."], [Boolean(firstGap), `Finish "${firstGap?.title}" first.`])}
              >
                {props.busy ? props.busyLabel : props.finishLabel}
              </button>
            ) : (
              <button
                key="continue"
                className="primary"
                type="button"
                disabled={current.missing.length > 0}
                title={whyDisabled(current.missing.length > 0, [current.missing.length > 0, `Still needed: ${current.missing.join(", ")}.`])}
                onClick={() => props.onStep(step + 1)}
              >
                Continue
              </button>
            )}
          </footer>
        </form>
      </div>
    </div>
  );
}

/** One "Check your answers" row. */
export function CheckRow({ label, value, onChange }: { label: string; value: ReactNode; onChange?: () => void }) {
  return (
    <div className="wizard-check-row">
      <dt>{label}</dt>
      <dd>{value || <em>Not given</em>}</dd>
      {onChange && <button type="button" className="step-fix-link" onClick={onChange}>Change</button>}
    </div>
  );
}
