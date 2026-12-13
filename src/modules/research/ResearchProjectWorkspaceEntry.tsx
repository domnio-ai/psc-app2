import { sentBackNote } from "../workflow/steps/reviewNote.ts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ResearchListCounts, ResearchProject, ResearchReportVersion } from "../../api";
import "./styles/research-workspace-readonly.css";
import "./styles/research-workspace-visual-v1.css";
import type { ResearchWorkspaceTab } from "./components/researchWorkspaceTab";
import { researchStepForTab, researchTabForStep } from "./steps/researchStepRoutes.ts";
import { nextActionFor } from "../workflow/steps/engine.ts";
import { researchFacts, researchFlow, researchStepDefs, type ResearchStepKey } from "../workflow/steps/researchSteps.ts";
import { SideField, SidePanelSection, StepWorkspace, type StepPrimary } from "../workflow/steps/StepWorkspace";
import type { StepFix } from "../workflow/steps/types.ts";

// A research project opens on its step page (spec 2026-12-11): Brief, Plan, Evidence, Report,
// Review, Publish. Each step shows the panels of the old tab it replaces; Activity is a sheet.

type Props = {
  project: ResearchProject & Partial<ResearchListCounts>;
  isManager: boolean;
  viewerId: string;
  researchTab: ResearchWorkspaceTab;
  onNavigate: (tab: ResearchWorkspaceTab) => void;
  notice: string;
  sourceCount: number;
  /** Linked published Repository documents currently loaded for this project. */
  linkedDocCount?: number;
  reportStarted: boolean;
  latestVersion: ResearchReportVersion | null;
  onBack: () => void;
  onClose: () => void;
  onArchive: () => void | Promise<void>;
  onDelete: () => void | Promise<void>;
  onPreviewBrief: () => void;
  /** Opens the brief ready to edit (managers) or to request a change (the lead). */
  onEditBrief?: () => void;
  onOpenReportBuilder: () => void;
  overview: ReactNode;
  children: ReactNode;
  readOnly?: boolean;
  readOnlyMessage?: string;
};

const dateText = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
};

export default function ResearchProjectWorkspaceEntry(props: Props) {
  const { project, researchTab, readOnly = false } = props;
  const facts = useMemo(() => researchFacts(project as ResearchProject & ResearchListCounts, {
    // Sources and linked documents as loaded now (so linking one counts at once); the server's
    // count covers lists that have not loaded yet.
    sources: Math.max(props.sourceCount + (props.linkedDocCount || 0), Number(project.evidence_count || 0)),
    linkedDocs: 0,
    reportStarted: props.reportStarted || Boolean(project.report_started),
    latestVersion: props.latestVersion,
  }), [project, props.sourceCount, props.linkedDocCount, props.reportStarted, props.latestVersion]);
  const flow = useMemo(() => researchFlow(facts), [facts]);
  const [selected, setSelected] = useState<ResearchStepKey>(researchStepForTab(researchTab, flow.current));
  const activityOpen = researchTab === "Activity";

  // A tab chosen elsewhere (a link, "open report builder" …) shows its step.
  useEffect(() => {
    if (researchTab === "Activity") return;
    if (researchTabForStep(selected) !== researchTab) setSelected(researchStepForTab(researchTab, flow.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [researchTab]);
  // A new project opens on its current step unless its address named one.
  useEffect(() => {
    const step = researchStepForTab(researchTab, flow.current);
    setSelected(step);
    if (researchTabForStep(step) !== researchTab && researchTab !== "Activity") props.onNavigate(researchTabForStep(step));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  // The project moving on (submitted, approved …) lands on its new current step.
  const lastCurrent = useRef(flow.current);
  useEffect(() => {
    if (lastCurrent.current !== flow.current) select(flow.current);
    lastCurrent.current = flow.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.current]);

  const select = (step: ResearchStepKey) => {
    setSelected(step);
    props.onNavigate(researchTabForStep(step));
  };

  const lead = project.lead_id === props.viewerId;
  const canManage = props.isManager || lead;
  const next = nextActionFor(researchStepDefs, flow, facts, props.viewerId);
  const mine = next.mine || (props.isManager && !["review"].includes(flow.current));

  // A fix opens its step, then brings forward the thing it names: the step's page renders after
  // the switch, so the target is looked for over the next frames.
  const reveal = (selector: string, open?: (element: HTMLElement) => void) => {
    let tries = 0;
    const find = () => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        if (tries++ < 30) window.requestAnimationFrame(find);
        return;
      }
      open?.(element);
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      element.classList.add("fix-highlight");
      window.setTimeout(() => element.classList.remove("fix-highlight"), 2400);
      const field = element.matches("input,select,textarea,button") ? element : element.querySelector<HTMLElement>("input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,button:not([disabled])");
      field?.focus({ preventScroll: true });
    };
    window.requestAnimationFrame(find);
  };
  const openDetails = (element: HTMLElement) => {
    const details = element.matches("details") ? element as HTMLDetailsElement : element.closest("details");
    if (details) details.open = true;
  };

  const onFix = (fix: StepFix) => {
    if (fix.step) select(fix.step as ResearchStepKey);
    // A pending milestone: go straight to its status, which is what clears the reminder.
    if (fix.action?.startsWith("milestone-status:")) {
      const title = fix.action.slice("milestone-status:".length);
      reveal(`select[aria-label="Status for ${title.replace(/["\\]/g, "\\$&")}"]`);
      return;
    }
    switch (fix.action) {
      case "open-report":
        props.onOpenReportBuilder();
        break;
      case "edit-brief":
        (props.onEditBrief || props.onPreviewBrief)();
        break;
      case "edit-reviewers":
        reveal('[data-fix-target="reviewers"]');
        break;
      case "edit-team":
        if (/oversight/i.test(fix.label || "")) reveal('[data-fix-target="oversight"] select');
        else reveal(".research-overview-disclosure", openDetails);
        break;
      case "add-milestone":
        reveal(".research-add-milestone", openDetails);
        break;
      case "open-plan":
        reveal(".research-milestones-panel");
        break;
      case "add-evidence":
        reveal(".research-repository-link-form, .research-source-form");
        break;
    }
  };

  let primary: StepPrimary | undefined;
  let detail = "";
  switch (flow.current) {
    case "brief":
      primary = { label: "Preview the research brief", onClick: props.onPreviewBrief };
      detail = "Check the question, objectives, methodology and timeline.";
      break;
    case "plan":
      detail = "Confirm the team, reviewers and milestones.";
      break;
    case "evidence":
      detail = "Link Repository documents and record the sources that support the research.";
      break;
    case "report":
      primary = canManage && !readOnly ? { label: props.reportStarted ? "Continue the report" : "Start the report", onClick: props.onOpenReportBuilder } : undefined;
      detail = sentBackNote(facts.latestReportStatus, props.latestVersion?.review_comments, facts.reviewerName) || "Preview the report, confirm the reviewer and submit a locked version when ready.";
      break;
    case "review":
      detail = "The submitted version is locked until the reviewer approves it or returns it.";
      break;
    case "publish":
      detail = "Generate the final report and publish it to the repository.";
      break;
  }

  const headerActions = props.isManager && !readOnly ? (
    <details className="research-project-options">
      <summary>Options</summary>
      <div>
        {project.status !== "Archived" ? (
          <button type="button" onClick={() => void props.onArchive()}>Archive research</button>
        ) : (
          <button type="button" className="danger" onClick={() => void props.onDelete()}>Delete permanently</button>
        )}
      </div>
    </details>
  ) : undefined;

  const side = (
    <>
      <SidePanelSection title="Project">
        <SideField label="Status" value={project.status || "Planning"} />
        <SideField label="Lead" value={project.lead_name || "Not chosen"} />
        {facts.reviewerName && <SideField label="Reviewer" value={facts.reviewerName} />}
      </SidePanelSection>
      <SidePanelSection title="Dates">
        {project.start_date && <SideField label="Start" value={dateText(project.start_date)} />}
        {project.end_date ? <SideField label="Due" value={dateText(project.end_date)} /> : <SideField label="Due" value="Not set" />}
      </SidePanelSection>
      <SidePanelSection title="Brief">
        <button type="button" className="step-fix-link" onClick={props.onPreviewBrief}>Preview the research brief ›</button>
      </SidePanelSection>
      <SidePanelSection title="Recent activity">
        <button type="button" className="step-fix-link" onClick={() => props.onNavigate("Activity")}>All activity ›</button>
      </SidePanelSection>
    </>
  );

  const meta = [
    `Lead: ${project.lead_name || "not chosen"}`,
    project.end_date ? `Due ${dateText(project.end_date)}` : "",
  ].filter(Boolean).join(" · ");

  return (
    <div className="research-workspace-frame">
      <div className="governed-workspace research-workspace research-project-workspace-entry" data-tab={researchTab}>
        <StepWorkspace
          className="research-step-workspace"
          crumbs={[{ label: "Research", onClick: props.onBack }, { label: project.title || "Untitled research project" }]}
          eyebrow="Research"
          title={project.title || "Untitled research project"}
          meta={meta}
          flow={flow}
          selected={selected}
          onSelect={select}
          next={{ ...next, mine, waitingLabel: mine ? null : next.waitingLabel, title: nextTitle(flow.current), primary, detail }}
          onMoveOn={canManage && !readOnly ? (step) => select(step) : undefined}
          onFix={onFix}
          side={side}
          toast={props.notice}
          headerActions={headerActions}
        >
          {readOnly && (
            <aside className="research-workspace-readonly-banner" role="status" aria-live="polite">
              <strong>Research workspace locked for review</strong>
              <span>{props.readOnlyMessage || "All research content is read-only until the submitted report is returned for changes."}</span>
            </aside>
          )}
          {activityOpen && (
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="button" className="step-secondary" onClick={() => select(selected)}>
                Back to {flow.steps.find((step) => step.key === selected)?.label}
              </button>
            </div>
          )}
          {researchTab === "Overview" && props.overview}
          <div
            className="research-workspace-content-boundary"
            data-readonly={readOnly ? "true" : "false"}
            aria-readonly={readOnly || undefined}
            data-active-tab={researchTab}
          >
            {props.children}
          </div>
        </StepWorkspace>
      </div>
    </div>
  );
}

function nextTitle(step: ResearchStepKey) {
  switch (step) {
    case "brief": return "Complete the research brief";
    case "plan": return "Plan the team, reviewers and milestones";
    case "evidence": return "Gather the evidence";
    case "report": return "Write and submit the report";
    case "review": return "The report is under review";
    default: return "Publish the final report";
  }
}
