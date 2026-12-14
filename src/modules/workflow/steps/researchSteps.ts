import type { ResearchListCounts, ResearchProject, ResearchReportVersion } from "../../../api";
import { deriveStepFlow } from "./engine.ts";
import type { StepCheck, StepDefinition, StepFlow } from "./types.ts";

export type ResearchStepKey = "brief" | "plan" | "evidence" | "report" | "review" | "publish";

export type ResearchFacts = {
  title: string;
  question: string;
  objectives: string;
  methodology: string;
  endDate: string | null;
  leadId: string;
  leadName: string;
  reviewerIds: string[];
  reviewerName: string;
  milestoneCount: number;
  pendingMilestones: number;
  /** Pending milestones by name (with owner), when the record carries them. */
  pendingMilestoneNames?: string[];
  /** Their plain titles, so a Fix can go to each one's status. */
  pendingMilestoneTitles?: string[];
  oversightManagerId: string | null;
  /** Research sources plus linked published repository documents. */
  evidenceCount: number;
  reportStarted: boolean;
  latestReportStatus: ResearchReportVersion["status"] | null;
  projectStatus: string;
};

const filled = (value: string | null | undefined) => Boolean(value && value.trim());
const check = (id: string, level: StepCheck["level"], ok: boolean, label: string, action: string, step: ResearchStepKey): StepCheck => ({
  id, level, ok, label, fix: { action, step, label },
});
const completed = (f: ResearchFacts) => f.projectStatus === "Completed";
const submittedOrLater = (f: ResearchFacts) => f.latestReportStatus === "Submitted" || f.latestReportStatus === "Approved" || completed(f);
const approvedOrLater = (f: ResearchFacts) => f.latestReportStatus === "Approved" || completed(f);
const lead = (f: ResearchFacts) => [f.leadId].filter(Boolean);
const leadName = (f: ResearchFacts) => f.leadName || "the research lead";
const reviewerName = (f: ResearchFacts) => f.reviewerName || "the reviewer";

export const researchStepDefs: StepDefinition<ResearchStepKey, ResearchFacts>[] = [
  {
    key: "brief",
    label: "Brief",
    unlockHint: "Start here",
    checks: (f) => [
      check("title", "block", filled(f.title), "Give the research a title", "edit-brief", "brief"),
      check("question", "block", filled(f.question), "Write the research question", "edit-brief", "brief"),
      check("objectives", "block", filled(f.objectives), "Write the objectives", "edit-brief", "brief"),
      check("methodology", "warn", filled(f.methodology), "Describe the methodology", "edit-brief", "brief"),
      check("end-date", "warn", Boolean(f.endDate), "Set an end date", "edit-brief", "brief"),
    ],
    actors: lead,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to complete the brief`,
  },
  {
    key: "plan",
    label: "Plan",
    unlockHint: "After the brief",
    checks: (f) => [
      check("lead", "block", Boolean(f.leadId), "Choose a research lead", "edit-team", "plan"),
      check("reviewer", "block", f.reviewerIds.length > 0, "Choose at least one reviewer", "edit-reviewers", "plan"),
      check("milestones", "warn", f.milestoneCount > 0, "Add at least one milestone", "add-milestone", "plan"),
      check("oversight", "warn", Boolean(f.oversightManagerId), "Name an oversight manager", "edit-team", "plan"),
      // Milestones are managed on the Plan step, so their reminders belong to it.
      ...(f.pendingMilestoneNames?.length
        ? f.pendingMilestoneNames.map((name, index) => check(`milestone-pending:${index}`, "warn", false,
          `Milestone "${name}" is still marked Pending: update its status`,
          f.pendingMilestoneTitles?.[index] ? `milestone-status:${f.pendingMilestoneTitles[index]}` : "open-plan", "plan"))
        : [check("milestones-pending", "warn", f.pendingMilestones === 0,
          `${f.pendingMilestones} ${f.pendingMilestones === 1 ? "milestone is" : "milestones are"} still pending`, "open-plan", "plan")]),
    ],
    actors: lead,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to finish the plan`,
  },
  {
    key: "evidence",
    label: "Evidence",
    unlockHint: "After the plan",
    checks: (f) => [
      check("evidence", "block", f.evidenceCount > 0, "Add at least one source or linked published document", "add-evidence", "evidence"),
    ],
    actors: lead,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to gather the evidence`,
  },
  {
    key: "report",
    label: "Report",
    unlockHint: "After evidence",
    checks: (f) => [check("report-started", "block", f.reportStarted, "Start the research report", "open-report", "report")],
    statusDone: submittedOrLater,
    actors: lead,
    waitingLabel: (f) => `Waiting for ${leadName(f)} to submit the report`,
  },
  {
    key: "review",
    label: "Review",
    unlockHint: "After you submit",
    checks: () => [],
    statusDone: approvedOrLater,
    actors: (f) => f.reviewerIds,
    waitingLabel: (f) => `Waiting for ${reviewerName(f)} to review`,
  },
  {
    key: "publish",
    label: "Publish",
    unlockHint: "After approval",
    checks: () => [],
    statusDone: completed,
    // The recorded approver publishes the controlled report.
    actors: (f) => f.reviewerIds,
    waitingLabel: (f) => `Waiting for ${reviewerName(f)} to publish the report`,
  },
];

export function researchFlow(f: ResearchFacts): StepFlow<ResearchStepKey> {
  const sentBack = f.latestReportStatus === "Changes Requested" || f.latestReportStatus === "Rejected";
  // A report sent back has passed the setup steps: it stays on Report, and old gaps only warn.
  const statusStep: ResearchStepKey | null = approvedOrLater(f) ? "publish" : f.latestReportStatus === "Submitted" ? "review" : sentBack ? "report" : null;
  return deriveStepFlow(researchStepDefs, f, {
    statusStep,
    returned: sentBack && !completed(f) ? "report" : null,
    blocked: f.latestReportStatus === "Rejected" && !completed(f) ? "report" : null,
  });
}

export function researchFacts(
  p: ResearchProject & ResearchListCounts,
  extra: { sources?: number; linkedDocs?: number; reportStarted?: boolean; latestVersion?: ResearchReportVersion | null } = {},
): ResearchFacts {
  const reviewers = p.reviewers || [];
  const milestones = p.milestones || [];
  const fromRecord = extra.sources !== undefined || extra.linkedDocs !== undefined;
  return {
    title: p.title || "",
    question: p.research_question || "",
    objectives: p.objectives || "",
    methodology: p.methodology || "",
    endDate: p.end_date,
    leadId: p.lead_id || "",
    leadName: p.lead_name || "",
    reviewerIds: reviewers.map((reviewer) => reviewer.reviewer_id),
    reviewerName: reviewers[0]?.name || "",
    milestoneCount: milestones.length,
    pendingMilestones: milestones.filter((m) => m.status === "Pending").length,
    pendingMilestoneNames: milestones.filter((m) => m.status === "Pending").map((m) => (m.owner_name ? `${m.title} (with ${m.owner_name})` : m.title)),
    pendingMilestoneTitles: milestones.filter((m) => m.status === "Pending").map((m) => m.title),
    oversightManagerId: p.oversight_manager_id || null,
    evidenceCount: fromRecord ? (extra.sources || 0) + (extra.linkedDocs || 0) : Number(p.evidence_count || 0),
    reportStarted: extra.reportStarted ?? Boolean(p.report_started),
    latestReportStatus: extra.latestVersion !== undefined ? extra.latestVersion?.status ?? null : p.latest_report_status ?? null,
    projectStatus: p.status || "",
  };
}
