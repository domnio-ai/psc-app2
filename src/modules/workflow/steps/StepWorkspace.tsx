import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { moveOnState } from "./engine.ts";
import type { NextAction, StepCheck, StepFix, StepFlow } from "./types.ts";
import "./step-workspace.css";

// The step page (spec 2026-12-11, 5.1): breadcrumb, band, step bar, Next step card, step content
// and a slim side panel. Every step can be opened; a future one says what it comes after.

/** `forEveryone`: a read-only action (such as reading a submitted report) shown to anyone
 *  watching the step, not only the person who must act. */
export type StepPrimary = { label: string; onClick: () => void; disabledReason?: string; forEveryone?: boolean };

type StepWorkspaceProps<K extends string> = {
  crumbs: { label: string; onClick?: () => void }[];
  eyebrow: string;
  title: string;
  meta: string;
  flow: StepFlow<K>;
  selected: K;
  onSelect: (key: K) => void;
  next: NextAction & { primary?: StepPrimary; detail?: string };
  /** Opens the "Before you move on" check for the current step; leave out on status-driven steps. */
  onMoveOn?: (target: K) => void;
  onFix: (fix: StepFix) => void;
  side: ReactNode;
  toast?: string;
  headerActions?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function StepWorkspace<K extends string>(props: StepWorkspaceProps<K>) {
  const { flow, selected, next } = props;
  const [checking, setChecking] = useState(false);
  const selectedIndex = flow.steps.findIndex((step) => step.key === selected);
  const currentIndex = flow.steps.findIndex((step) => step.key === flow.current);
  const currentView = flow.steps[currentIndex];
  const following = flow.steps[currentIndex + 1];
  const selectedView = flow.steps[selectedIndex];
  const earlierOpen = selectedIndex > currentIndex ? flow.steps[selectedIndex - 1] : null;
  // Two or more steps ahead there is nothing to do yet: say so instead of repeating the next
  // step's page underneath.
  const notReachedYet = selectedIndex > currentIndex + 1;
  // The list this page was opened from: a labelled way back, so nobody closes the app to leave.
  const back = props.crumbs[0];
  const canOfferMoveOn = Boolean(props.onMoveOn && following && selected === flow.current && next.mine && currentView.state !== "done");

  return (
    <div className={`step-workspace ${props.className || ""}`} data-current-step={flow.current} data-selected-step={selected}>
      <nav className="step-crumbs" aria-label="Breadcrumb">
        {props.crumbs.map((crumb, index) => (
          <span key={`${crumb.label}-${index}`}>
            {index > 0 && <span aria-hidden="true"> › </span>}
            {crumb.onClick ? <button type="button" onClick={crumb.onClick}>{crumb.label}</button> : <span aria-current="page">{crumb.label}</span>}
          </span>
        ))}
      </nav>
      <header className="step-band">
        {back?.onClick && (
          <button type="button" className="step-band-back" onClick={back.onClick}>← Back to {back.label}</button>
        )}
        <div className="step-band-title">
          <small>{props.eyebrow}</small>
          <h1>{props.title}</h1>
          {props.meta && <p>{props.meta}</p>}
        </div>
        {props.headerActions && <div className="step-band-actions">{props.headerActions}</div>}
      </header>
      <StepBar flow={flow} selected={selected} onSelect={props.onSelect} />
      <div className={props.toast ? "step-toast" : "step-toast-slot"} role="status">{props.toast}</div>
      <div className="step-body">
        <main className="step-main">
          {selected === flow.current || !selectedView ? (
            <NextStepCard
              next={next}
              moveOn={canOfferMoveOn ? { label: `Move on to ${following.label}`, onClick: () => setChecking(true) } : undefined}
              onFix={props.onFix}
            />
          ) : (
            // Looking at another step: say which, show its own reminders, and offer the way back,
            // instead of repeating the current step's card on every page.
            <section className="step-viewing" aria-label="Step you are viewing">
              <div>
                <small>{selectedView.state === "done" ? "Done" : selectedIndex < currentIndex ? "Earlier step" : "Coming up"}</small>
                <h2>{selectedView.label}</h2>
                {selectedView.checks.filter((check) => !check.ok).length > 0 && (
                  <ul className="step-next-missing">
                    {selectedView.checks.filter((check) => !check.ok).slice(0, 4).map((check) => (
                      <li key={check.id} className={check.level}>
                        <span>{check.level === "block" ? "Missing: " : "Worth checking: "}{check.label}</span>
                        {next.mine && fixLink(check, props.onFix)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <button type="button" className="step-secondary" onClick={() => props.onSelect(flow.current)}>
                Back to {currentView.label}: {next.mine ? next.title : next.waitingLabel || next.title}
              </button>
            </section>
          )}
          {earlierOpen && earlierOpen.state !== "done" && (
            <p className="step-upcoming-note">This step comes after {earlierOpen.label}, which isn't done yet.{notReachedYet ? ` It opens once ${currentView.label} and ${earlierOpen.label} are done.` : ""}</p>
          )}
          {selectedView?.returned && (
            <p className={`step-returned-note ${selectedView.blocked ? "blocked" : ""}`}>
              {selectedView.blocked ? "Rejected: this step is locked until a manager reopens it." : "Returned for changes: revise and submit again."}
            </p>
          )}
          {!notReachedYet && props.children}
        </main>
        <aside className="step-side" aria-label="Details">{props.side}</aside>
      </div>
      {checking && following && (
        <MoveOnDialog
          stepLabel={currentView.label}
          nextLabel={following.label}
          checks={currentView.checks}
          onStay={() => setChecking(false)}
          onMove={() => {
            setChecking(false);
            props.onMoveOn?.(following.key);
          }}
          onFix={(fix) => {
            setChecking(false);
            props.onFix(fix);
          }}
        />
      )}
    </div>
  );
}

export function StepBar<K extends string>({ flow, selected, onSelect }: { flow: StepFlow<K>; selected: K; onSelect: (key: K) => void }) {
  return (
    <nav className="step-bar" aria-label="Steps">
      {flow.steps.map((step, index) => (
        <button
          key={step.key}
          type="button"
          className={`step-bar-item ${step.state} ${step.returned ? "returned" : ""} ${step.blocked ? "blocked" : ""} ${step.key === selected ? "selected" : ""}`}
          aria-current={step.key === selected ? "step" : undefined}
          aria-label={`${step.label}, ${step.returned ? (step.blocked ? "Rejected" : "Returned for changes") : step.hint}`}
          onClick={() => onSelect(step.key)}
        >
          <span className="step-bar-number" aria-hidden="true">{step.state === "done" ? "✓" : step.returned ? "↺" : index + 1}</span>
          <span className="step-bar-text" aria-hidden="true">
            {step.label}
            <em>{step.returned ? (step.blocked ? "Rejected" : "Returned for changes") : step.hint}</em>
          </span>
        </button>
      ))}
    </nav>
  );
}

function fixLink(check: StepCheck, onFix: (fix: StepFix) => void) {
  if (!check.fix || (!check.fix.action && !check.fix.step)) return null;
  return (
    <button type="button" className="step-fix-link" onClick={() => onFix(check.fix!)}>
      {check.fix.action?.startsWith("open-task:") ? "Open task ›" : "Fix ›"}
    </button>
  );
}

export function NextStepCard({ next, moveOn, onFix }: {
  next: NextAction & { primary?: StepPrimary; detail?: string };
  moveOn?: { label: string; onClick: () => void };
  onFix: (fix: StepFix) => void;
}) {
  const blocking = next.missing.filter((check) => check.level === "block");
  const primary = next.mine || next.primary?.forEveryone ? next.primary : undefined;
  const reason = primary?.disabledReason;
  return (
    <section className="step-next" aria-label="Next step">
      <div className="step-next-text">
        <small>Next step</small>
        <h2>{next.mine ? next.title : next.waitingLabel || next.title}</h2>
        {next.detail && <p>{next.detail}</p>}
        {next.missing.length > 0 && (
          <ul className="step-next-missing">
            {next.missing.slice(0, 4).map((check) => (
              <li key={check.id} className={check.level}>
                <span>{check.level === "block" ? "Missing: " : "Worth checking: "}{check.label}</span>
                {next.mine && fixLink(check, onFix)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {(primary || moveOn) && (
        <div className="step-next-actions">
          {primary && (
            <>
              <button type="button" className="step-primary" disabled={Boolean(reason)} title={reason} onClick={primary.onClick}>
                {primary.label}
              </button>
              {reason && <span className="step-why">{reason}</span>}
            </>
          )}
          {!primary && moveOn && (
            <>
              <button type="button" className="step-primary" onClick={moveOn.onClick}>{moveOn.label}</button>
              {blocking.length > 0 && <span className="step-why">{blocking[0].label} first</span>}
            </>
          )}
          {primary && moveOn && <button type="button" className="step-secondary" onClick={moveOn.onClick}>{moveOn.label}</button>}
        </div>
      )}
    </section>
  );
}

export function MoveOnDialog({ stepLabel, nextLabel, checks, onMove, onStay, onFix }: {
  stepLabel: string;
  nextLabel: string;
  checks: StepCheck[];
  onMove: () => void;
  onStay: () => void;
  onFix: (fix: StepFix) => void;
}) {
  const state = moveOnState(checks);
  const dialogRef = useRef<HTMLElement>(null);
  const outstanding = state.blocking.length + state.warnings.length;
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onStay(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onStay]);
  const reason = state.canMove ? undefined : "Finish the items under \"Must be done first\" before moving on.";
  const group = (title: string, items: StepCheck[], tone: string, mark: string) =>
    items.length > 0 && (
      <div className={`step-check-group ${tone}`}>
        <h3>{title}</h3>
        <ul>
          {items.map((check) => (
            <li key={check.id}>
              <span><span aria-hidden="true">{mark} </span>{check.label}</span>
              {tone !== "ok" && fixLink(check, onFix)}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="step-dialog-backdrop">
      <section ref={dialogRef} className="step-dialog" role="dialog" aria-modal="true" aria-labelledby="step-dialog-title">
        <header>
          <small id="step-dialog-title">Before you move on</small>
          <h2>{outstanding === 0 ? `${stepLabel} is complete` : `${outstanding} ${outstanding === 1 ? "thing still needs" : "things still need"} attention`}</h2>
        </header>
        <div className="step-dialog-body">
          {group("Must be done first", state.blocking, "block", "✕")}
          {group("Worth checking", state.warnings, "warn", "!")}
          {group("Done", state.done, "ok", "✓")}
        </div>
        <footer>
          <button type="button" className="step-secondary" onClick={onStay}>Stay on {stepLabel}</button>
          <button type="button" className="step-primary" disabled={!state.canMove} title={reason} onClick={onMove}>
            {state.label === "anyway" ? "Move on anyway" : `Move on to ${nextLabel}`}
          </button>
        </footer>
        {reason && <p className="step-why step-dialog-why">{reason}</p>}
      </section>
    </div>
  );
}

export function SidePanelSection({ title, children, emptyAddLabel, onAdd }: {
  title: string;
  children?: ReactNode;
  emptyAddLabel?: string;
  onAdd?: () => void;
}) {
  const empty = children === undefined || children === null || children === false || children === "";
  return (
    <section className="step-side-section">
      <h3>{title}</h3>
      {empty
        ? emptyAddLabel && (onAdd ? <button type="button" className="step-add" onClick={onAdd}>+ {emptyAddLabel}</button> : <span className="step-add muted">Not added yet</span>)
        : children}
    </section>
  );
}

export function SideField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="step-side-field">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/** Short save confirmations at the top of the content; cleared after 3 s. */
export function useStepToast() {
  const [toast, setToast] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((message: string) => {
    window.clearTimeout(timer.current);
    setToast(message);
    timer.current = window.setTimeout(() => setToast(""), 3000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { toast, show };
}

/** The small step dots a list row shows, with a few words. */
export function StepDots<K extends string>({ flow, words }: { flow: StepFlow<K>; words?: string }) {
  const current = flow.steps.find((step) => step.key === flow.current)!;
  return (
    <span className="step-dots" aria-label={`Step: ${current.label}${words ? `, ${words}` : ""}`}>
      {flow.steps.map((step) => (
        <i key={step.key} className={step.state} aria-hidden="true" />
      ))}
      <span aria-hidden="true">{current.label}{words ? ` · ${words}` : ""}</span>
    </span>
  );
}
