import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import "./public-research-request.css";

type Result = Awaited<ReturnType<typeof api.trackPublicSubmission>>;
const when = (value: string) => new Date(value).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const KIND_LABEL: Record<string, string> = { Request: "Research request", Proposal: "Research proposal", Feedback: "Feedback" };

/** Sign-in page: anyone follows what they sent with "Talk to us", by reference and tracking code (or email). */
export default function PublicTrackSubmission({ onClose }: { onClose: () => void }) {
  const [reference, setReference] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const firstField = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    firstField.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ready = reference.trim().length >= 6 && secret.trim().length >= 4;
  const look = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const value = secret.trim();
      setResult(await api.trackPublicSubmission(value.includes("@") ? { reference: reference.trim(), email: value } : { reference: reference.trim(), code: value }));
    } catch (cause) {
      setResult(null);
      setError(cause instanceof Error ? cause.message : "We could not look that up. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="public-request-backdrop" onClick={onClose}>
      <section className="public-request public-track" role="dialog" aria-modal="true" aria-labelledby="public-track-title" onClick={(event) => event.stopPropagation()}>
        <header className="public-request-head">
          <div>
            <small>PUBLIC SERVICE COMMISSION · RESEARCH DEPARTMENT</small>
            <h2 id="public-track-title">Track a submission</h2>
            <p>Enter the reference you were given, with your tracking code or the email address you used.</p>
          </div>
          <button type="button" className="public-request-close" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <form className="public-request-form" onSubmit={look} noValidate>
          <section className="public-request-section">
            <div className="public-request-two">
              <label>Reference
                <input ref={firstField} value={reference} maxLength={30} onChange={(event) => setReference(event.target.value)} placeholder="e.g. PRQ-2026-0004" />
              </label>
              <label>Tracking code or email
                <input value={secret} maxLength={200} autoComplete="off" onChange={(event) => setSecret(event.target.value)} placeholder="e.g. K7MX2QPA" />
              </label>
            </div>
          </section>
          {error && <p className="public-request-error" role="alert">{error}</p>}
          {result && (
            <section className="public-track-result" aria-live="polite">
              <header>
                <small>{KIND_LABEL[result.kind] || result.kind} · {result.reference}</small>
                <h3>{result.title}</h3>
                <span className={`public-track-status status-${result.status.toLowerCase().replace(/\s+/g, "-")}`}>{result.status}</span>
              </header>
              <ol className="public-track-steps">
                {result.steps.map((step) => (
                  <li key={`${step.label}-${step.at}`}><b>{step.label}</b><span>{when(step.at)}</span></li>
                ))}
              </ol>
              {result.researchRequest && <p className="public-track-note">Your request was accepted as research request <strong>{result.researchRequest}</strong>.</p>}
              {result.reply && (
                <div className="public-track-reply">
                  <small>REPLY FROM THE RESEARCH DEPARTMENT</small>
                  <p>{result.reply}</p>
                </div>
              )}
            </section>
          )}
          <footer>
            <button type="button" className="public-request-secondary" onClick={onClose}>Close</button>
            <button type="submit" className="public-request-primary" disabled={!ready || busy}
              title={whyDisabled(!ready || busy, [busy, "Looking it up…"], [!ready, "Enter the reference and your tracking code or email."])}>
              {busy ? "Looking it up…" : "Track"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
