import { sentBackNote } from "../../workflow/steps/reviewNote.ts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import BudgetPanel from "../../budgets/BudgetPanel";
import "../assignment-workspace.css";
import "../assignment-report-direct-entry-v2.css";
import "../assignment-workspace-simple-v1.css";
import "../assignment-overview-v5.css";
import type { ApiAssignment, ApiAssignmentTask, AssignmentListCounts } from "../../../api";
import { whyDisabled } from "../../../components/whyDisabled";
import { assignmentFacts, assignmentFlow, assignmentStepDefs, type AssignmentStepKey } from "../../workflow/steps/assignmentSteps.ts";
import { forViewer, nextActionFor } from "../../workflow/steps/engine.ts";
import { SideField, SidePanelSection, StepDots, StepWorkspace, type StepPrimary } from "../../workflow/steps/StepWorkspace";
import { taskFacts, taskFlow } from "../../workflow/steps/taskSteps.ts";
import type { StepFix } from "../../workflow/steps/types.ts";
import { focusWhenReady } from "../../workflow/steps/focusWhenReady";

// An assignment opens on its step page (spec 2026-12-11): Brief, Team, Tasks, Report, Review, Close.

export const assignmentStepSlugs: AssignmentStepKey[] = ["brief", "team", "tasks", "report", "review", "close"];

export type MemberRequest = {
  id: string;
  status: string;
  requested_user_name: string;
  requested_user_role?: string | null;
  requested_user_division?: string | null;
  reason: string;
};

type Props = {
  assignment: ApiAssignment & AssignmentListCounts;
  tasks: ApiAssignmentTask[];
  /** False for someone who can't see every task: the Tasks rules then use the summary counts. */
  seesAllTasks: boolean;
  finalReport: { id: string; title: string; status: string; reviewer_id?: string | null; reviewer_name?: string | null } | null;
  /** The latest review comment on the final report, loaded when it was sent back. */
  finalReportReviewComment?: string;
  viewerId: string;
  isLead: boolean;
  isManager: boolean;
  daysRemaining: number | null;
  notice: string;
  /** Step to open on (from the address); null opens the current step. */
  requestedStep: { step: AssignmentStepKey; n: number } | null;
  onStepChange: (step: AssignmentStepKey) => void;
  activityOpen: boolean;
  onActivityOpenChange: (open: boolean) => void;
  onClose: () => void;
  /** Opens the editor with only the brief or only the team. */
  onEditBrief: (section?: "brief" | "team") => void;
  onRequestMember: () => void;
  onCreateTask: () => void;
  onOpenTask: (task: ApiAssignmentTask) => void;
  onOpenReport: (id: string, readOnly: boolean) => void;
  onOpenResearch?: () => void;
  memberRequests: MemberRequest[];
  canDecideMemberRequests: boolean;
  memberRequestComments: Record<string, string>;
  memberRequestSaving: boolean;
  onMemberRequestComment: (id: string, value: string) => void;
  onDecideMemberRequest: (request: MemberRequest, decision: "Approved" | "Rejected") => void;
  slots: { evidence: ReactNode; reports: ReactNode; activity: ReactNode; felix?: ReactNode };
};

const dateText = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
};
/** Initials for an avatar, skipping titles such as "Mr." or "Dr.". */
const initials = (name: string) =>
  name.split(/\s+/).filter((part) => part && !/^(mr|mrs|ms|miss|dr|prof|eng|hon)\.?$/i.test(part)).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
const AVATAR_COLOURS = ["#1f5c45", "#7a4a00", "#173b66", "#6b2a5c", "#8c3b1f", "#2f5d6b", "#4b4f8c", "#5a6b1f"];
/** A steady colour per person, so the same member looks the same on every screen. */
const avatarColour = (key: string) => AVATAR_COLOURS[[...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % AVATAR_COLOURS.length];
const ROLE_LABEL: Record<string, string> = { Lead: "Assignment lead", Contributor: "Contributor", Reviewer: "Reviewer" };

export default function AssignmentStepPage(props: Props) {
  const { assignment, tasks } = props;
  const facts = useMemo(() => assignmentFacts(
    { ...assignment, final_report_started: Boolean(props.finalReport) || assignment.final_report_started, final_report_status: props.finalReport?.status ?? assignment.final_report_status },
    tasks,
    {
      // A team-scope manager sees only some tasks: those are named, the rest are counted.
      partial: !props.seesAllTasks,
      ...(props.finalReport?.reviewer_id ? { reviewerIds: [props.finalReport.reviewer_id], reviewerName: props.finalReport.reviewer_name || "" } : {}),
    },
  ), [assignment, tasks, props.seesAllTasks, props.finalReport]);
  const flow = useMemo(() => assignmentFlow(facts), [facts]);
  const [selected, setSelectedState] = useState<AssignmentStepKey>(props.requestedStep?.step || flow.current);
  const setSelected = (step: AssignmentStepKey) => {
    setSelectedState(step);
    props.onActivityOpenChange(false);
  };
  // A new assignment opens on the linked step, else its current one.
  useEffect(() => {
    setSelectedState(props.requestedStep?.step || flow.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment.id]);
  // The assignment moving on (a report submitted, approved …) lands on its new current step. Only a
  // status change counts: tasks finishing loading must not override a linked or chosen step.
  // A step asked for by address stays until the person does something on the page: the final
  // report's status arriving after the page loads must not move them off it.
  const statusKey = `${facts.status}|${facts.workflowStatus}|${facts.finalReportStatus}`;
  const lastStatus = useRef(statusKey);
  const pinnedByAddress = useRef(Boolean(props.requestedStep));
  useEffect(() => {
    if (lastStatus.current !== statusKey && !pinnedByAddress.current) setSelectedState(flow.current);
    lastStatus.current = statusKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);
  // The page asks for a step (a link, or an action elsewhere opening the reports).
  useEffect(() => {
    if (props.requestedStep) {
      pinnedByAddress.current = true;
      setSelectedState(props.requestedStep.step);
    }
  }, [props.requestedStep]);
  useEffect(() => props.onStepChange(selected), [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const canManage = props.isLead || props.isManager;
  // Editing the brief, dates and team uses the assignment editor, which is for managers.
  const canEdit = props.isManager;
  // A manager acts for the lead on the setup steps; a lead gets no Fix link for the brief and team
  // editor, which refuses non-managers.
  const next = forViewer(nextActionFor(assignmentStepDefs, flow, facts, props.viewerId), {
    actsAnyway: props.isManager && ["brief", "team", "tasks", "report", "close"].includes(flow.current),
    cannotFix: canEdit ? [] : ["edit-brief", "edit-team"],
  });
  const mine = next.mine;
  const firstBlock = next.missing.find((check) => check.level === "block");

  const onFix = (fix: StepFix) => {
    if (fix.step) setSelected(fix.step as AssignmentStepKey);
    const action = fix.action || "";
    if (action === "edit-brief" || action === "edit-team") {
      props.onEditBrief(action === "edit-team" ? "team" : "brief");
      // The editor opens with the cursor in the field this fix is about.
      const field = fix.field;
      if (field) {
        focusWhenReady(() => {
          const label = [...document.querySelectorAll(".assignment-editor label")].find((item) => item.firstChild?.textContent?.trim() === field);
          return (label?.querySelector("select, input, textarea") as HTMLElement | null) ?? null;
        });
      }
    }
    else if (action === "add-member") props.onRequestMember();
    else if (action === "new-task") props.onCreateTask();
    else if (action === "open-report") openReport();
    else if (action.startsWith("open-task:")) {
      const task = tasks.find((item) => item.id === action.slice("open-task:".length));
      if (task) props.onOpenTask(task);
    }
  };
  const openReport = () => {
    if (props.finalReport) props.onOpenReport(props.finalReport.id, props.finalReport.status === "Final");
    else document.querySelector(".assignment-step-reports")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  let primary: StepPrimary | undefined;
  let detail = "";
  switch (flow.current) {
    case "brief":
      primary = canEdit ? { label: "Complete the brief", onClick: () => props.onEditBrief("brief") } : undefined;
      break;
    case "team":
      if (firstBlock?.id === "members" && props.isLead) primary = { label: "Request a member", onClick: props.onRequestMember };
      else if (canEdit) primary = { label: "Edit the team", onClick: () => props.onEditBrief("team") };
      break;
    case "tasks":
      if (firstBlock?.fix?.action?.startsWith("open-task:")) primary = { label: "Open task", onClick: () => onFix(firstBlock.fix!) };
      else if (facts.taskCount === 0 && canManage) primary = { label: props.isManager ? "Assign a task" : "Request a task", onClick: props.onCreateTask };
      detail = facts.taskCount ? `${facts.taskReportsApproved} of ${facts.taskCount} task reports approved.` : "Add tasks only when work needs to be delegated.";
      break;
    case "report":
      primary = canManage ? { label: props.finalReport ? "Open the final report" : "Start the final report", onClick: openReport } : undefined;
      detail = sentBackNote(props.finalReport?.status, props.finalReportReviewComment, props.finalReport?.reviewer_name);
      break;
    case "review":
      primary = { label: "Open the report to review", onClick: openReport };
      break;
    case "close":
      primary = canManage && props.finalReport ? { label: "Open the approved report", onClick: openReport } : undefined;
      detail = "Generate the final report and close the assignment.";
      break;
  }

  const lead = (assignment.members || []).find((member) => member.role === "Lead");
  const pending = props.memberRequests.filter((request) => request.status === "Pending");
  const brief: [string, string | undefined | null][] = [
    ["Description", assignment.description],
    ["Objective", assignment.objective],
    ["Scope", assignment.scope],
    ["Instructions", assignment.instructions],
    ["Expected output", assignment.expected_output],
  ];
  const filledBrief = brief.filter(([, value]) => Boolean(value && String(value).trim())) as [string, string][];

  // The viewer's own tasks come first and are marked, as the old "Assigned to me" panel did.
  const mineFirst = [...tasks]
    .filter((task) => !task.archived_at)
    .sort((a, b) => Number(b.owner_id === props.viewerId) - Number(a.owner_id === props.viewerId));

  const content: Record<AssignmentStepKey, ReactNode> = {
    brief: (
      <>
        <section className="step-card" aria-label="Brief">
          <h2>Brief</h2>
          {filledBrief.length ? (
            <div className="step-field-grid">
              {filledBrief.map(([label, value]) => <div key={label}><span>{label}</span><p className="step-text-block">{value}</p></div>)}
            </div>
          ) : <p className="step-text-block">No brief has been written yet.</p>}
          {canEdit && <button type="button" className="step-secondary" onClick={() => props.onEditBrief("brief")}>Edit the brief</button>}
        </section>
        <details className="step-card">
          <summary>Documents and evidence</summary>
          {props.slots.evidence}
        </details>
        <details className="step-card">
          <summary>Budget</summary>
          <BudgetPanel entityType="assignment" entityId={assignment.id} />
        </details>
      </>
    ),
    team: (
      <section className="step-card" aria-label="Team">
        <h2>Team</h2>
        {(assignment.members || []).length ? (
          <ul className="step-team-list">
            {[...(assignment.members || [])].sort((a, b) => Number(b.role === "Lead") - Number(a.role === "Lead")).map((member) => (
              <li key={member.id} className={member.role === "Lead" ? "is-lead" : undefined}>
                <b aria-hidden="true" className="step-avatar" style={{ background: avatarColour(member.id) }}>{initials(member.name)}</b>
                <span className="step-team-name">
                  <strong>{member.name}</strong>
                  {member.supervisor_name && <small>Reports to {member.supervisor_name}</small>}
                </span>
                <span className={`step-team-role${member.role === "Lead" ? " lead" : ""}`}>{ROLE_LABEL[member.role] || member.role}</span>
              </li>
            ))}
          </ul>
        ) : <p className="step-text-block">No one is on the team yet.</p>}
        {pending.map((request) => (
          <div className="step-card" key={request.id} style={{ marginTop: 10 }}>
            <strong>Team request · pending: {request.requested_user_name}</strong>
            <p className="step-text-block">{request.reason}</p>
            {props.canDecideMemberRequests ? (
              <>
                <textarea
                  rows={2}
                  aria-label={`Decision note for ${request.requested_user_name}`}
                  placeholder="Decision note; required when declining"
                  value={props.memberRequestComments[request.id] || ""}
                  onChange={(event) => props.onMemberRequestComment(request.id, event.target.value)}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                  <button type="button" className="step-secondary" disabled={props.memberRequestSaving} title={whyDisabled(props.memberRequestSaving, [props.memberRequestSaving, "Please wait: the last action is still finishing."])} onClick={() => props.onDecideMemberRequest(request, "Rejected")}>Decline</button>
                  <button type="button" className="step-primary" disabled={props.memberRequestSaving} title={whyDisabled(props.memberRequestSaving, [props.memberRequestSaving, "Please wait: the last action is still finishing."])} onClick={() => props.onDecideMemberRequest(request, "Approved")}>Approve member</button>
                </div>
              </>
            ) : <em>Awaiting the lead's supervisor</em>}
          </div>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          {props.isLead && <button type="button" className="step-secondary" onClick={props.onRequestMember}>+ Request a member</button>}
          {canEdit && <button type="button" className="step-secondary" onClick={() => props.onEditBrief("team")}>Edit the team</button>}
        </div>
      </section>
    ),
    tasks: (
      <section className="step-card" aria-label="Tasks">
        <h2>Tasks</h2>
        {tasks.length ? (
          <ul className="step-plain-list">
            {mineFirst.map((task) => (
              <li key={task.id}>
                <span>
                  <strong>{task.title}</strong>
                  {task.owner_id === props.viewerId && <span className="step-mine-tag">Yours</span>}<br />
                  <StepDots flow={taskFlow(taskFacts(task))} words={task.owner_name || "No owner"} />
                </span>
                <button type="button" className="step-secondary" onClick={() => props.onOpenTask(task)}>Open</button>
              </li>
            ))}
          </ul>
        ) : <p className="step-text-block">{props.seesAllTasks ? "No tasks yet. The assignment can be reported directly." : `${facts.taskCount} tasks; you can open the ones you work on.`}</p>}
        {canManage && <button type="button" className="step-secondary" style={{ marginTop: 10 }} onClick={props.onCreateTask}>+ {props.isManager ? "Assign a task" : "Request a task"}</button>}
      </section>
    ),
    report: <div className="assignment-step-reports">{props.slots.reports}</div>,
    review: <div className="assignment-step-reports">{props.slots.reports}</div>,
    close: <div className="assignment-step-reports">{props.slots.reports}</div>,
  };

  const days = props.daysRemaining;
  const meta = [
    `Lead: ${lead?.name || "not chosen"}`,
    assignment.due_date ? `Due ${dateText(assignment.due_date)}` : "",
    days === null ? "" : days < 0 ? `${Math.abs(days)} days overdue` : days === 0 ? "Due today" : `${days} days left`,
  ].filter(Boolean).join(" · ");

  const side = (
    <>
      <SidePanelSection title="Dates">
        {assignment.start_date && <SideField label="Start" value={dateText(assignment.start_date)} />}
        {assignment.due_date ? <SideField label="Due" value={dateText(assignment.due_date)} /> : null}
        {!assignment.start_date && !assignment.due_date && canEdit && <button type="button" className="step-add" onClick={() => props.onEditBrief("brief")}>+ Add dates</button>}
      </SidePanelSection>
      <SidePanelSection title="Priority"><SideField label="Level" value={assignment.priority || "Normal"} /></SidePanelSection>
      {assignment.research_title && (
        <SidePanelSection title="Linked research">
          {props.onOpenResearch ? <button type="button" className="step-fix-link" onClick={props.onOpenResearch}>{assignment.research_title}</button> : assignment.research_title}
        </SidePanelSection>
      )}
      {props.finalReport?.reviewer_name && (
        <SidePanelSection title="Report reviewer"><SideField label="Reviewer" value={props.finalReport.reviewer_name} /></SidePanelSection>
      )}
      <SidePanelSection title="Recent activity">
        <button type="button" className="step-fix-link" onClick={() => props.onActivityOpenChange(true)}>All activity ›</button>
      </SidePanelSection>
      {props.slots.felix && <SidePanelSection title="Ask Felix">{props.slots.felix}</SidePanelSection>}
    </>
  );

  return (
    <div
      className="collab-drawer governed-workspace assignment-workspace assignment-step-host"
      data-tab="steps"
      onPointerDownCapture={() => { pinnedByAddress.current = false; }}
      onKeyDownCapture={() => { pinnedByAddress.current = false; }}
    >
    <StepWorkspace
      className="assignment-step-workspace"
      crumbs={[{ label: "Assignments", onClick: props.onClose }, { label: assignment.title }]}
      eyebrow="Assignment"
      title={assignment.title}
      meta={meta}
      flow={flow}
      selected={selected}
      onSelect={setSelected}
      next={{ ...next, mine, waitingLabel: mine ? null : next.waitingLabel, title: nextTitle(flow.current, facts.taskCount), primary, detail }}
      onMoveOn={canManage ? (step) => setSelected(step) : undefined}
      onFix={onFix}
      side={side}
      toast={props.notice}
    >
      {props.activityOpen ? (
        <section className="step-card" aria-label="Activity">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2>Activity</h2>
            <button type="button" className="step-secondary" onClick={() => props.onActivityOpenChange(false)}>Back to {flow.steps.find((s) => s.key === selected)?.label}</button>
          </div>
          {props.slots.activity}
        </section>
      ) : content[selected]}
    </StepWorkspace>
    </div>
  );
}

function nextTitle(step: AssignmentStepKey, taskCount: number) {
  switch (step) {
    case "brief": return "Complete the brief";
    case "team": return "Set up the team";
    case "tasks": return taskCount ? "Get every task report approved" : "Delegate work as tasks, or report directly";
    case "report": return "Write and submit the final report";
    case "review": return "Review the final report";
    default: return "Finalise and close the assignment";
  }
}
