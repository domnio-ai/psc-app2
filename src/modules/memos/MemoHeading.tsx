import "./memo-heading.css";

export type MemoHeadingFields = {
  from: string;
  to: string;
  through?: string;
  date: string;
  subject: string;
  reference?: string;
  classification?: string;
};

const ordinal = (day: number) => {
  const rest = day % 100;
  if (rest >= 11 && rest <= 13) return `${day}th`;
  return `${day}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] || "th"}`;
};
/** "14th December, 2026", as PSC memos write dates (and as the downloaded PDF does). */
export const memoDate = (value?: string | null) => {
  const date = value ? new Date(value) : new Date();
  const month = date.toLocaleDateString("en-GB", { month: "long", timeZone: "Africa/Nairobi" });
  const day = Number(date.toLocaleDateString("en-GB", { day: "numeric", timeZone: "Africa/Nairobi" }));
  const year = date.toLocaleDateString("en-GB", { year: "numeric", timeZone: "Africa/Nairobi" });
  return `${ordinal(day)} ${month}, ${year}`;
};

/** The top of a memo's page in the editor: the standard PSC internal-memo heading, as printed. */
export default function MemoHeading({ fields }: { fields: MemoHeadingFields }) {
  const marked = ["CONFIDENTIAL", "RESTRICTED"].includes(String(fields.classification || "").toUpperCase());
  const rows: [string, string | undefined, boolean?][] = [
    ["From", fields.from],
    ["To", fields.to],
    ["Through", fields.through],
    ["Date", fields.date],
    ["Ref", fields.reference],
    ["SUBJECT", fields.subject ? fields.subject.toUpperCase() : "", true],
  ];
  return (
    <header className="memo-heading" aria-label="Memo heading">
      {marked && <p className="memo-heading-marking">{String(fields.classification).toUpperCase()}</p>}
      <img src="/psc-logo.png" alt="Public Service Commission logo" />
      <strong className="memo-heading-org">PUBLIC SERVICE COMMISSION</strong>
      <strong className="memo-heading-kind">INTERNAL MEMO</strong>
      <hr />
      <dl>
        {rows.filter(([, value]) => String(value || "").trim()).map(([label, value, bold]) => (
          <div key={label} className={bold ? "memo-heading-subject" : undefined}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <hr />
    </header>
  );
}
