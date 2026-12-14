import { useEffect, useState } from "react";
import { fetchDocumentContributors, type DocumentContributor } from "./liveDocumentApi";

export type DocumentControlMeta = {
  reference?: string;
  assignment?: string;
  preparedBy?: string;
  reviewer?: string;
  status?: string;
  version?: string;
  classification?: string;
  savedAt?: string;
};

const REFRESH_MS = 60_000;

/** The document control block at the top of a report's first page. "Prepared by" credits every
 *  contributor with what they did, from the document's own records. */
export default function DocumentControl({ documentId, token, title, kicker, meta, refreshKey }: {
  documentId: string;
  token: string;
  title: string;
  kicker: string;
  meta: DocumentControlMeta;
  /** Changes when the document is saved, so new contributors appear without a reload. */
  refreshKey?: unknown;
}) {
  const [contributors, setContributors] = useState<DocumentContributor[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchDocumentContributors(documentId, token)
        .then((body) => { if (!cancelled) setContributors(body.contributors); })
        .catch(() => { if (!cancelled) setContributors((previous) => previous ?? []); });
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [documentId, token, refreshKey]);

  const rows: [string, string | undefined][] = [
    ["Reference", displayReference(meta.reference, kicker)],
    ["Assignment", meta.assignment],
    ["Status", meta.status || "Draft"],
    ["Version", meta.version],
    ["Reviewer", meta.reviewer],
    ["Classification", meta.classification],
    ["Last saved", meta.savedAt ? formatDate(meta.savedAt) : undefined],
  ];
  return (
    <section className="doc-control" aria-label="Document control" contentEditable={false}>
      <header className="doc-control-brand">
        <img src="/psc-logo.png" alt="" aria-hidden="true" />
        <div><strong>Public Service Commission</strong><span>Research Department</span></div>
      </header>
      <p className="doc-control-kicker">{kicker}</p>
      <h1 className="doc-control-title">{title}</h1>
      <dl className="doc-control-meta">
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <div className="doc-control-prepared">
        <h2>Prepared by</h2>
        {contributors === null ? (
          <p className="doc-control-quiet">{meta.preparedBy || "Loading contributors…"}</p>
        ) : contributors.length ? (
          <PreparedByTable contributors={contributors} />
        ) : (
          <p className="doc-control-quiet">{meta.preparedBy || "No contributors recorded yet."}</p>
        )}
      </div>
    </section>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Nairobi" }).format(date);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A record id reads as the short reference the report preview prints (TSK-1A2B3C4D for tasks). */
function displayReference(reference: string | undefined, kicker: string) {
  if (!reference || !UUID.test(reference)) return reference;
  const short = reference.slice(0, 8).toUpperCase();
  return kicker === "Task report" ? `TSK-${short}` : short;
}

/** Every contributor, their role and what they did: the "Prepared by" credit. */
export function PreparedByTable({ contributors }: { contributors: DocumentContributor[] }) {
  return (
    <table className="prepared-by-table">
      <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Contribution</th></tr></thead>
      <tbody>
        {contributors.map((person) => (
          <tr key={person.id}>
            <th scope="row">{person.name}{person.title && <small>{person.title}</small>}</th>
            <td>{person.role}</td>
            <td>{person.contribution}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
