import "./step-workspace.css";

// The three list counters (spec 2026-12-11, 5.4). Each is a filter; choosing it again clears it.

export type ListFilter = "needsMe" | "inProgress" | "overdue" | null;

export function ListCounters({ counts, filter, onFilter, label }: {
  counts: { needsMe: number; inProgress: number; overdue: number };
  filter: ListFilter;
  onFilter: (filter: ListFilter) => void;
  label: string;
}) {
  const items: [Exclude<ListFilter, null>, string, number][] = [
    ["needsMe", "Needs me", counts.needsMe],
    ["inProgress", "In progress", counts.inProgress],
    ["overdue", "Overdue", counts.overdue],
  ];
  return (
    <div className="step-list-counters" role="group" aria-label={label}>
      {items.map(([key, text, count]) => (
        <button
          key={key}
          type="button"
          className={`step-list-counter${key === "overdue" && count ? " is-overdue" : ""}`}
          aria-pressed={filter === key}
          onClick={() => onFilter(filter === key ? null : key)}
        >
          <strong>{count}</strong>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

export function matchesListFilter(filter: ListFilter, row: { done: boolean; needsMe: boolean; overdue: boolean }) {
  if (!filter) return true;
  if (row.done) return false;
  if (filter === "needsMe") return row.needsMe;
  if (filter === "inProgress") return !row.needsMe;
  return row.overdue;
}
