import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import "./public-research-request.css";

type Kind = "Request" | "Proposal";
const EMPTY = { kind: "Request" as Kind, title: "", description: "", organisation: "", name: "", email: "", phone: "", consent: false, website: "" };

/** The sign-in page's public form: anyone can send the Commission a research request or proposal. */
export default function PublicResearchRequest({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  // When the form opened: a person takes longer than a few seconds to fill it in.
  const openedAt = useRef(Date.now());
  const firstField = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    firstField.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((current) => ({ ...current, ...patch }));
  const missing = [
    form.title.trim().length < 5 && "a title",
    form.description.trim().length < 20 && "a description (20 characters or more)",
    form.organisation.trim().length < 2 && "your organisation",
    form.name.trim().length < 2 && "your name",
    !/^\S+@\S+\.\S+$/.test(form.email.trim()) && "a valid email address",
    !form.consent && "your agreement to how your details are used",
  ].filter(Boolean) as string[];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (missing.length) { setError(`Still needed: ${missing.join(", ")}.`); return; }
    setSending(true);
    setError("");
    try {
      const result = await api.submitPublicResearchRequest({ ...form, elapsedMs: Date.now() - openedAt.current });
      setReference(result.reference);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your request could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="public-request-backdrop" onClick={onClose}>
      <section className="public-request" role="dialog" aria-modal="true" aria-labelledby="public-request-title" onClick={(event) => event.stopPropagation()}>
        <header className="public-request-head">
          <div>
            <small>PUBLIC SERVICE COMMISSION · RESEARCH DEPARTMENT</small>
            <h2 id="public-request-title">Request research from the Commission</h2>
            <p>Send a research request or a proposal. The Research Department reviews every submission.</p>
          </div>
          <button type="button" className="public-request-close" aria-label="Close" onClick={onClose}>×</button>
        </header>

        {reference ? (
          <div className="public-request-done" role="status">
            <span className="public-request-tick" aria-hidden="true">✓</span>
            <h3>Thank you. Your submission has been received.</h3>
            <p>Your reference is <strong>{reference}</strong>. Keep it for any follow-up with the Research Department.</p>
            <p>The Department will review it and contact you at the email address you gave.</p>
            <button type="button" className="public-request-primary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <form className="public-request-form" onSubmit={submit} noValidate>
            <fieldset className="public-request-kind">
              <legend>What are you sending?</legend>
              {(["Request", "Proposal"] as const).map((kind) => (
                <label key={kind} className={form.kind === kind ? "active" : ""}>
                  <input type="radio" name="public-request-kind" checked={form.kind === kind} onChange={() => set({ kind })} />
                  <strong>{kind === "Request" ? "A request for research" : "A research proposal"}</strong>
                  <small>{kind === "Request" ? "Ask the Commission to study a question." : "Propose research you would like carried out or done together."}</small>
                </label>
              ))}
            </fieldset>
            <label>Title
              <input ref={firstField} value={form.title} maxLength={240} onChange={(event) => set({ title: event.target.value })} placeholder="e.g. Staff mobility between county governments" />
            </label>
            <label>Describe the research
              <textarea rows={5} value={form.description} maxLength={6000} onChange={(event) => set({ description: event.target.value })} placeholder="What should be studied, why it matters and how the findings would be used." />
            </label>
            <div className="public-request-two">
              <label>Organisation
                <input value={form.organisation} maxLength={200} onChange={(event) => set({ organisation: event.target.value })} placeholder="Ministry, county, institution or 'Member of the public'" />
              </label>
              <label>Your name
                <input value={form.name} maxLength={160} autoComplete="name" onChange={(event) => set({ name: event.target.value })} />
              </label>
              <label>Email
                <input type="email" value={form.email} maxLength={200} autoComplete="email" onChange={(event) => set({ email: event.target.value })} />
              </label>
              <label>Phone <span className="public-request-optional">(optional)</span>
                <input type="tel" value={form.phone} maxLength={40} autoComplete="tel" onChange={(event) => set({ phone: event.target.value })} />
              </label>
            </div>
            {/* Left empty by people; bots that fill every field are ignored. */}
            <label className="public-request-trap" aria-hidden="true">Website
              <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(event) => set({ website: event.target.value })} />
            </label>
            <label className="public-request-consent">
              <input type="checkbox" checked={form.consent} onChange={(event) => set({ consent: event.target.checked })} />
              <span>I agree that the Public Service Commission may store my details and contact me about this submission, in line with the Data Protection Act, 2019.</span>
            </label>
            {error && <p className="public-request-error" role="alert">{error}</p>}
            <footer>
              <button type="button" className="public-request-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="public-request-primary" disabled={sending} title={whyDisabled(sending, [sending, "Sending…"])}>{sending ? "Sending…" : "Send submission"}</button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
