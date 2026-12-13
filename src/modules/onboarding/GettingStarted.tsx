import { useState } from "react";
import type { OnboardingState } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import "./onboarding.css";

/** The dashboard's "Getting started" list for a new member's first two weeks. */
export default function GettingStarted({ checklist, onOpen, onShowWelcome, onDismiss }: {
  checklist: OnboardingState["checklist"];
  onOpen: (screen: string) => void;
  onShowWelcome: () => void;
  onDismiss: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const done = checklist.steps.filter((step) => step.done).length;
  const total = checklist.steps.length;
  const percent = Math.round((done / total) * 100);

  return (
    <section className="onboarding-checklist" aria-labelledby="onboarding-checklist-title">
      <header>
        <div>
          <small>GETTING STARTED</small>
          <h2 id="onboarding-checklist-title">Your first steps in REDESY</h2>
          <p>{done} of {total} done · this list stays for {checklist.daysLeft} more day{checklist.daysLeft === 1 ? "" : "s"}</p>
        </div>
        <button type="button" className="onboarding-link" disabled={busy} title={whyDisabled(busy, [busy, "Please wait."])}
          onClick={async () => { setBusy(true); try { await onDismiss(); } finally { setBusy(false); } }}>Hide this list</button>
      </header>
      <div className="onboarding-checklist-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Getting started progress">
        <span style={{ width: `${percent}%` }} />
      </div>
      <ol>
        {checklist.steps.map((step) => (
          <li key={step.key} className={step.done ? "done" : ""}>
            <span className="onboarding-tick" role="img" aria-label={step.done ? "Done" : "Not done yet"}>{step.done ? "✓" : ""}</span>
            <span className="onboarding-step-text"><strong>{step.label}</strong><small>{step.hint}</small></span>
            {!step.done && (step.key === "welcome"
              ? <button type="button" className="onboarding-step-go" onClick={onShowWelcome}>Open</button>
              : step.destination && <button type="button" className="onboarding-step-go" onClick={() => onOpen(step.destination!)}>Go</button>)}
          </li>
        ))}
      </ol>
    </section>
  );
}
