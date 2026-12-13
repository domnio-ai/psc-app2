import type { PulseData, PulseRow } from "./pulseTypes";

/* Managers and supervisors switch the left pane between their own work and the team they
   manage. "mine" keeps only the records the person owns or must review; "team" is the
   whole reporting line the pulse already returns. */
export type WorkScope = "mine" | "team";

export const WORK_SCOPE_STORAGE_KEY = "app2.sidebar.workScope";

export const myWorkNavGroups: { label: string; items: string[] }[] = [
  { label: "Main", items: ["Dashboard"] },
  { label: "My Work", items: ["Assignments", "Tasks", "Research Repository", "Public Feedback"] },
  { label: "Updates", items: ["Notifications", "Calendar"] },
  { label: "Collaboration", items: ["Messages", "Meetings", "Memos"] },
  { label: "Tools", items: ["Document Repository", "AI Researcher"] },
];

export const manageTeamNavGroups: { label: string; items: string[] }[] = [
  { label: "Overview", items: ["Dashboard"] },
  { label: "Oversight", items: ["Reviews & Approvals", "Assignments", "Tasks", "Research Repository", "Public Feedback"] },
  { label: "Insight", items: ["Reports & Analytics", "Notice Board"] },
  { label: "People", items: ["Team & Users"] },
  { label: "Administration", items: ["Felix Administration", "Audit Logs", "Settings"] },
];

export const navGroupsForScope = (scope: WorkScope) =>
  scope === "team" ? manageTeamNavGroups : myWorkNavGroups;

export const scopeNavLabel = (scope: WorkScope, label: string) =>
  scope === "team" && label === "Dashboard" ? "Team overview" : undefined;

/* Modules whose rows carry an owned flag and are narrowed on the My work tab. The Document
   Repository is a shared library: it always shows every record the person may open. */
const PERSONAL_MODULES = ["Assignments", "Tasks", "Research Repository", "Reports & Analytics"];

const isMine = (row: PulseRow) => Boolean(row.owned || row.myReview);

const countRows = (rows: PulseRow[]) => {
  const counts: Record<string, number> = { All: 0 };
  for (const row of rows) for (const bucket of row.buckets) counts[bucket] = (counts[bucket] || 0) + 1;
  return counts;
};

export function scopePulse(data: PulseData | null, scope: WorkScope): PulseData | null {
  if (!data || scope === "team") return data;
  const modules = { ...data.modules };
  const cardCounts = { ...(data.cardCounts || {}) };
  for (const name of PERSONAL_MODULES) {
    const module = modules[name];
    if (!module) continue;
    const rows = module.rows.filter(isMine);
    modules[name] = { rows, counts: { ...Object.fromEntries(Object.keys(module.counts).map((key) => [key, 0])), ...countRows(rows) } };
    cardCounts[name] = rows.length;
  }
  return { ...data, modules, cardCounts, scope: "Own work and assigned reviews" };
}
