import { useEffect, useRef, useState, type ReactElement } from "react";
import { api } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import "./public-research-request.css";

type Kind = "Request" | "Proposal" | "Feedback";
/** Small line icons for the three choices (decorative). */
const KIND_ICONS: Record<"Request" | "Proposal" | "Feedback", ReactElement> = {
  Request: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /><path d="M9.2 9.3a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" /><path d="M11 14.6v.1" /></svg>,
  Proposal: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h7l4 4v13H7z" /><path d="M14 3.5v4h4" /><path d="M9.5 12h6M9.5 15h6M9.5 18h3.5" /></svg>,
  Feedback: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 5.5h15v10h-8l-4 3.5v-3.5h-3z" /><path d="M8 9.5h8M8 12.5h5" /></svg>,
};
/** What each choice means, in plain words, and how the form reads for it. */
const KINDS: Record<Kind, { label: string; hint: string; titleLabel: string; titlePlaceholder: string; bodyLabel: string; bodyPlaceholder: string }> = {
  Request: {
    label: "Ask us to research a question",
    hint: "You have a question or problem and want the Commission to study it and report back.",
    titleLabel: "Your question",
    titlePlaceholder: "e.g. Why do technical staff leave county governments?",
    bodyLabel: "Tell us more",
    bodyPlaceholder: "What you want to know, why it matters and how the findings would be used.",
  },
  Proposal: {
    label: "Propose a study",
    hint: "You already have a research idea or plan and want to carry it out with, or for, the Commission.",
    titleLabel: "Title of the study",
    titlePlaceholder: "e.g. Staff mobility between county governments",
    bodyLabel: "Describe the study",
    bodyPlaceholder: "Aims, approach, who would do the work, timing and what you need from the Commission.",
  },
  Feedback: {
    label: "Give feedback",
    hint: "Comments on our research, publications or this service. Praise, corrections and suggestions are all welcome.",
    titleLabel: "Subject",
    titlePlaceholder: "e.g. Comments on the 2026 Values and Principles report",
    bodyLabel: "Your feedback",
    bodyPlaceholder: "What you would like the Research Department to know.",
  },
};
const EMPTY = { kind: "Request" as Kind, title: "", description: "", organisation: "", name: "", email: "", phone: "", consent: false, anonymous: false, website: "" };

/** The sign-in page's public form: anyone can send the Commission a research request or proposal. */
export default function PublicResearchRequest({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const [trackingCode, setTrackingCode] = useState("");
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
  // Only feedback can be anonymous; then no contact details or consent are asked for.
  const anonymous = form.kind === "Feedback" && form.anonymous;
  const missing = anonymous ? [
    form.title.trim().length < 5 && "a subject",
    form.description.trim().length < 20 && "your feedback (20 characters or more)",
  ].filter(Boolean) as string[] : [
    form.title.trim().length < 5 && (form.kind === "Feedback" ? "a subject" : "a title"),
    form.description.trim().length < 20 && (form.kind === "Feedback" ? "your feedback (20 characters or more)" : "a description (20 characters or more)"),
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
      const result = await api.submitPublicResearchRequest(anonymous
        ? { kind: form.kind, title: form.title, description: form.description, organisation: form.organisation, anonymous: true, website: form.website, elapsedMs: Date.now() - openedAt.current }
        : { ...form, anonymous: false, elapsedMs: Date.now() - openedAt.current });
      setReference(result.reference);
      setTrackingCode(result.trackingCode || "");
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
            <h2 id="public-request-title">Talk to us</h2>
            <p>Ask us to research a question, propose a study, or give feedback. The Research Department reads every submission. No account needed.</p>
          </div>
          <button type="button" className="public-request-close" aria-label="Close" onClick={onClose}>×</button>
        </header>

        {reference ? (
          <div className="public-request-done" role="status">
            <span className="public-request-tick" aria-hidden="true">✓</span>
            <h3>Thank you. Your submission has been received.</h3>
            <p>Your reference is <strong>{reference}</strong>{trackingCode && <> and your tracking code is <strong>{trackingCode}</strong></>}.</p>
            <p>Keep both: use <b>Track a submission</b> on the sign-in page to follow it. The tracking code is shown only now.</p>
            <p>{anonymous ? "The Research Department will read it. As it was sent anonymously, we cannot reply." : "The Department will review it and contact you at the email address you gave."}</p>
            <button type="button" className="public-request-primary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <form className="public-request-form" onSubmit={submit} noValidate>
            <fieldset className="public-request-kind">
              <legend>What would you like to do?</legend>
              {(Object.keys(KINDS) as Kind[]).map((kind) => (
                <label key={kind} className={form.kind === kind ? "active" : ""}>
                  <input type="radio" name="public-request-kind" checked={form.kind === kind} onChange={() => set({ kind })} />
                  <span className="public-request-kind-icon">{KIND_ICONS[kind]}</span>
                  <strong>{KINDS[kind].label}</strong>
                  <small>{KINDS[kind].hint}</small>
                </label>
              ))}
            </fieldset>
            <section className="public-request-section" aria-labelledby="public-request-about">
            <h3 id="public-request-about"><b>1</b> What it is about</h3>
            <label>{KINDS[form.kind].titleLabel}
              <input ref={firstField} value={form.title} maxLength={240} onChange={(event) => set({ title: event.target.value })} placeholder={KINDS[form.kind].titlePlaceholder} />
            </label>
            <label>{KINDS[form.kind].bodyLabel}
              <textarea rows={5} value={form.description} maxLength={6000} onChange={(event) => set({ description: event.target.value })} placeholder={KINDS[form.kind].bodyPlaceholder} />
              <span className={`public-request-count${form.description.trim().length >= 20 ? " ok" : ""}`}>
                {form.description.trim().length < 20 ? `At least 20 characters · ${form.description.trim().length} so far` : `${form.description.length} of 6000 characters`}
              </span>
            </label>
            </section>
            <section className="public-request-section" aria-labelledby="public-request-you">
            <h3 id="public-request-you"><b>2</b> About you <small>{anonymous ? "Nothing that identifies you is kept, so we cannot reply." : "So we can reply. Your details are used only for this submission."}</small></h3>
            {form.kind === "Feedback" && (
              <label className="public-request-anonymous">
                <input type="checkbox" checked={form.anonymous} onChange={(event) => set({ anonymous: event.target.checked })} />
                <span><strong>Send anonymously</strong><small>Your name, email and phone are not asked for or kept. We will read your feedback but cannot reply to it.</small></span>
              </label>
            )}
            <div className="public-request-two">
              <label>Organisation {anonymous && <span className="public-request-optional">(optional)</span>}
                <input value={form.organisation} maxLength={200} onChange={(event) => set({ organisation: event.target.value })} placeholder="Ministry, county, institution or 'Member of the public'" />
              </label>
              {!anonymous && <>
              <label>Your name
                <input value={form.name} maxLength={160} autoComplete="name" onChange={(event) => set({ name: event.target.value })} />
              </label>
              <label>Email
                <input type="email" value={form.email} maxLength={200} autoComplete="email" onChange={(event) => set({ email: event.target.value })} />
              </label>
              <label>Phone <span className="public-request-optional">(optional)</span>
                <input type="tel" value={form.phone} maxLength={40} autoComplete="tel" onChange={(event) => set({ phone: event.target.value })} />
              </label>
              </>}
            </div>
            </section>
            {/* Left empty by people; bots that fill every field are ignored. */}
            <label className="public-request-trap" aria-hidden="true">Website
              <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(event) => set({ website: event.target.value })} />
            </label>
            {!anonymous && <label className="public-request-consent">
              <input type="checkbox" checked={form.consent} onChange={(event) => set({ consent: event.target.checked })} />
              <span>I agree that the Public Service Commission may store my details and contact me about this submission, in line with the Data Protection Act, 2019.</span>
            </label>}
            {error && <p className="public-request-error" role="alert">{error}</p>}
            <footer>
              <button type="button" className="public-request-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="public-request-primary" disabled={sending} title={whyDisabled(sending, [sending, "Sending…"])}>{sending ? "Sending…" : form.kind === "Feedback" ? "Send feedback" : form.kind === "Proposal" ? "Send proposal" : "Send question"}</button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
