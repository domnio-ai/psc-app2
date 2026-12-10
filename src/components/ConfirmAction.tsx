import { useEffect, useRef, useState } from "react";
import "./confirm-action.css";

/* One confirmation dialog for every action that cannot simply be undone: submit, return,
   approve, recall, delete. It says what will happen and what it means afterwards (for a
   submit: the report locks and how it opens again). With `acknowledge`, the person ticks a
   box before the action button works. Call `confirmAction(...)` anywhere; ConfirmActionHost
   is mounted once in the app. */
export type ConfirmOptions = {
  title: string;
  message: string;
  /** What happens afterwards, one line each. */
  consequences?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  /** "danger" for delete, reject and anything that removes work. */
  tone?: "normal" | "danger";
  /** Text of the box to tick before the action button works. */
  acknowledge?: string;
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };
let show: ((pending: Pending) => void) | null = null;

/** Resolves true when the person confirms, false when they cancel. Falls back to the browser prompt before the host mounts. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (!show) return Promise.resolve(window.confirm(`${options.title}\n\n${options.message}`));
  return new Promise((resolve) => show?.({ ...options, resolve }));
}

/** The consequences of submitting a report for review, worded the same everywhere. */
export function submitConsequences(reviewerName: string | null | undefined) {
  const reviewer = reviewerName?.trim() || "the reviewer";
  return [
    `The report locks: you and your co-authors can no longer edit it.`,
    `It opens again only if ${reviewer} returns it for changes.`,
    `You can recall it yourself until ${reviewer} starts the review, comments or decides.`,
  ];
}

export function ConfirmActionHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show = (next) => { setAcknowledged(false); setPending(next); };
    return () => { show = null; };
  }, []);
  useEffect(() => {
    if (!pending) return;
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!pending) return null;
  const close = (ok: boolean) => { pending.resolve(ok); setPending(null); };
  const blocked = Boolean(pending.acknowledge) && !acknowledged;
  return (
    <div className="confirm-action-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(false); }}>
      <section className={`confirm-action confirm-action--${pending.tone || "normal"}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-action-title" aria-describedby="confirm-action-message">
        <header className="confirm-action__band">
          <span className="confirm-action__over">Please confirm</span>
          <h2 id="confirm-action-title">{pending.title}</h2>
        </header>
        <div className="confirm-action__body">
          <p id="confirm-action-message">{pending.message}</p>
          {!!pending.consequences?.length && (
            <div className="confirm-action__after">
              <span>What happens next</span>
              <ul>{pending.consequences.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          )}
          {pending.acknowledge && (
            <label className="confirm-action__ack">
              <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
              <span>{pending.acknowledge}</span>
            </label>
          )}
        </div>
        <footer className="confirm-action__foot">
          <button ref={cancelRef} type="button" onClick={() => close(false)}>{pending.cancelLabel || "Cancel"}</button>
          <button
            type="button"
            className="confirm-action__go"
            disabled={blocked}
            title={blocked ? "Tick the box above to confirm you understand." : undefined}
            onClick={() => close(true)}
          >
            {pending.confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}

/** Why a record is locked, what opens it and who acts; Uwazi's lock notice. No unlock button:
    only a Recall while the person may still recall. */
export function LockedNotice({ reason, opensFor, actor, onRecall, recallBusy }: {
  reason: string;
  opensFor: string;
  actor: string;
  onRecall?: () => void;
  recallBusy?: boolean;
}) {
  return (
    <div className="locked-notice" role="note">
      <span className="locked-notice__label">Locked</span>
      <p>Locked because {reason}. It opens again when {actor} {opensFor}.</p>
      {onRecall && <button type="button" onClick={onRecall} disabled={recallBusy} title={recallBusy ? "Recalling the report." : undefined}>{recallBusy ? "Recalling..." : "Recall"}</button>}
    </div>
  );
}
