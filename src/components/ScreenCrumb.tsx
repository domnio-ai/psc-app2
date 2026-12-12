import "./screen-crumb.css";

/** The one way back on a screen or reader: "Parent / Current", as on every workspace band.
 *  Replaces the old "← Back" buttons. The parent is a link-style button; the current
 *  place is plain text. Colours come from the band or header it sits in. */
export default function ScreenCrumb({
  parent,
  current,
  onBack,
  className = "",
}: {
  parent: string;
  current: string;
  onBack: () => void;
  className?: string;
}) {
  return (
    <nav className={`screen-crumb ${className}`.trim()} aria-label="Breadcrumb">
      <button type="button" className="screen-crumb-link" onClick={onBack}>
        {parent}
      </button>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{current}</span>
    </nav>
  );
}
