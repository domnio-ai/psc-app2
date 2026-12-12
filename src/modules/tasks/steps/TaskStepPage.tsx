import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ApiAssignmentTask, ApiAttachment, GeneratedDocumentSummary, KnowledgeItem } from "../../../api";
import { whyDisabled } from "../../../components/whyDisabled";
import { forViewer, nextActionFor } from "../../workflow/steps/engine.ts";
import { SideField, SidePanelSection, StepWorkspace, type StepPrimary } from "../../workflow/steps/StepWorkspace";
import { taskFacts, taskFlow, taskStepDefs, type TaskStepKey } from "../../workflow/steps/taskSteps.ts";
import type { StepFix } from "../../workflow/steps/types.ts";
import "../../assignments/components/task-admin-v5.css";
import { focusWhenReady } from "../../workflow/steps/focusWhenReady";

// The task opens on its step page (spec 2026-12-11, 5.1 and 5.3): Work, Draft, Review, Finalise,
// Complete. The existing report, review and admin panels are passed in as step content.

export type TaskStepForm = {
  status: string;
  progress: number;
  priority: string;
  dueDate: string;
  startDate: string;
};

type Props = {
  task: ApiAssignmentTask;
  viewerId: string;
  assignmentTitle: string;
  canEditDetails: boolean;
  /** A manager or the assignment lead: may set the task's owner and reviewer. */
  canSetOwnerAndReviewer: boolean;
  isManager: boolean;
  isOwner: boolean;
  isReviewer: boolean;
  busy: boolean;
  notice: string;
  latestReview: { action: string; comment: string } | null;
  form: TaskStepForm;
  onFormChange: (patch: Partial<TaskStepForm>) => void;
  /** Saves the side-panel fields (called on blur); the page shows the result as a toast. */
  onCommitDetails: () => void;
  onStartTask: () => void;
  documents: { generated: GeneratedDocumentSummary[]; files: ApiAttachment[]; repository: KnowledgeItem[] };
  attaching: boolean;
  onAttach: (file: File) => void;
  onOpenGeneratedDocument: (id: string) => void;
  onDownloadAttachment: (file: ApiAttachment) => void;
  onOpenRepositoryDocument: (item: KnowledgeItem) => void;
  onOpenReport: () => void;
  onOpenSavedReport: () => void;
  reportActionLabel: string;
  onClose: () => void;
  onOpenAssignment?: () => void;
  onArchive: () => void;
  onRequestDelete: () => void;
  /** Step content supplied by the page: today's panels. */
  slots: {
    editDetails?: ReactNode;
    reportAccess?: ReactNode;
    lockedNotice?: ReactNode;
    reviewDecision?: ReactNode;
    readOnly?: ReactNode;
  };
};

const dateText = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
};

export default function TaskStepPage(props: Props) {
  const { task, documents } = props;
  const documentCount = documents.generated.length + documents.files.length + documents.repository.length;
  const facts = useMemo(
    () => taskFacts(task, { supportingDocCount: documentCount, latestReviewAction: props.latestReview?.action }),
    [task, documentCount, props.latestReview?.action],
  );
  const flow = useMemo(() => taskFlow(facts), [facts]);
  const [selected, setSelected] = useState<TaskStepKey>(flow.current);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The field a Fix link asked for: the details open on it, with the cursor in it.
  const [detailsFocus, setDetailsFocus] = useState<string | null>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!detailsOpen || !detailsFocus || !detailsRef.current) return;
    detailsRef.current.querySelectorAll("details").forEach((inner) => { inner.open = true; });
    const wanted = detailsFocus;
    const details = detailsRef.current;
    focusWhenReady(() => {
      const label = [...details.querySelectorAll("label")].find((item) => item.textContent?.trim().startsWith(wanted));
      return (label?.querySelector("select, input, textarea") as HTMLElement | null) ?? null;
    });
    setDetailsFocus(null);
  }, [detailsOpen, detailsFocus]);
  // A new task, or the task moving on (submitted, approved …), lands on its current step.
  useEffect(() => setSelected(flow.current), [task.id, flow.current]);

  const setupGap = flow.current === "work" && (!task.owner_id || !task.reviewer_id);
  // Whoever can set a missing owner or reviewer acts on it; others get no Fix link for it.
  const next = forViewer(nextActionFor(taskStepDefs, flow, facts, props.viewerId), {
    actsAnyway: setupGap && props.canSetOwnerAndReviewer,
    cannotFix: props.canSetOwnerAndReviewer ? [] : ["choose-owner", "choose-reviewer", "edit-purpose", "edit-output"],
  });
  // Starting the task is the owner's own button below, not a set-up fix.
  const firstBlock = next.missing.find((check) => check.level === "block" && check.id !== "started");
  const blockedTask = task.status === "Blocked";

  const onFix = (fix: StepFix) => {
    if (fix.step) setSelected(fix.step as TaskStepKey);
    const action = fix.action || "";
    if (action === "start-task") props.onStartTask();
    else if (action === "open-report") props.onOpenReport();
    else if (action === "attach-document") focusWhenReady(() => document.getElementById("task-step-attach"));
    else if (["choose-owner", "choose-reviewer", "edit-purpose", "edit-output"].includes(action)) {
      setDetailsFocus({ "choose-owner": "Assigned to", "choose-reviewer": "Task report reviewer", "edit-purpose": "Purpose", "edit-output": "Expected output" }[action] || null);
      setDetailsOpen(true);
    }
    else if (action === "edit-due-date") focusWhenReady(() => document.getElementById("task-step-due"));
  };

  let primary: StepPrimary | undefined;
  let detail = "";
  if (flow.current === "work") {
    if (firstBlock) {
      primary = props.canSetOwnerAndReviewer
        ? { label: firstBlock.label, onClick: () => onFix(firstBlock.fix!) }
        : undefined;
      detail = props.canSetOwnerAndReviewer ? "" : "A manager or the assignment lead sets the owner and reviewer.";
    } else if (task.status === "Not Started") {
      // The owner starts the task; an authorised manager may start it for them.
      primary = {
        label: next.mine ? "Start task" : `Start task for ${task.owner_name || "the owner"}`,
        onClick: props.onStartTask,
        disabledReason: whyDisabled(props.busy, [props.busy, "Please wait: the last action is still finishing."]),
        forEveryone: Boolean(props.canSetOwnerAndReviewer),
      };
    }
  } else if (flow.current === "draft") {
    detail = props.latestReview?.action === "TASK_REPORT_CHANGES_REQUESTED" ? "Your reviewer asked for changes. Revise the report and submit it again." : `When the report is ready, submit it to ${task.reviewer_name || "your reviewer"}.`;
    primary = {
      label: props.reportActionLabel,
      onClick: props.onOpenReport,
      disabledReason: whyDisabled(blockedTask || props.busy, [blockedTask, "This report was rejected: a manager must reopen it first."], [props.busy, "Please wait: the last action is still finishing."]),
    };
  } else if (flow.current === "review") {
    primary = { label: "Open submitted report", onClick: props.onOpenSavedReport, forEveryone: true };
    detail = "Read the submitted version, then approve it, ask for changes or reject it.";
  } else if (flow.current === "finalise") {
    detail = "Generate the final task report and save it to the repository to complete the task.";
  }

  const editable = props.canEditDetails && task.contribution_status === "Draft";
  const commitOnBlur = { onBlur: () => props.onCommitDetails() };

  const side = (
    <>
      <SidePanelSection title="Task">
        <SideField label="Output" value={task.expected_output || "Task Report"} />
        {editable ? (
          <>
            <label>Priority
              <select value={props.form.priority} onChange={(e) => props.onFormChange({ priority: e.target.value })} {...commitOnBlur}>
                {["Low", "Normal", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <label>Due date
              <input id="task-step-due" type="date" value={props.form.dueDate} onChange={(e) => props.onFormChange({ dueDate: e.target.value })} {...commitOnBlur} />
            </label>
          </>
        ) : (
          <>
            <SideField label="Priority" value={task.priority} />
            {task.due_date && <SideField label="Due" value={dateText(task.due_date)} />}
          </>
        )}
      </SidePanelSection>
      {editable && task.owner_id && (
        <SidePanelSection title="Progress">
          <label>Status
            <select value={props.form.status} onChange={(e) => props.onFormChange({ status: e.target.value })} {...commitOnBlur}>
              <option>Not Started</option>
              <option>In Progress</option>
              <option>Blocked</option>
              {task.status === "Completed" && <option>Completed</option>}
            </select>
          </label>
          <label>Progress ({props.form.progress}%)
            <input type="range" min="0" max="100" step="5" value={props.form.progress} onChange={(e) => props.onFormChange({ progress: Number(e.target.value) })} {...commitOnBlur} />
          </label>
        </SidePanelSection>
      )}
      <SidePanelSection title="People">
        <SideField label="Owner" value={task.owner_name || "Not chosen"} />
        <SideField label="Reviewer" value={task.reviewer_name || "Not chosen"} />
      </SidePanelSection>
      {task.task_purpose && (
        <SidePanelSection title="Purpose"><p className="step-text-block">{task.task_purpose}</p></SidePanelSection>
      )}
      <SidePanelSection title="Supporting documents">
        <ul className="step-plain-list">
          {documents.generated.map((item) => (
            <li key={`g-${item.id}`}><span>{item.title}</span><button type="button" className="step-fix-link" onClick={() => props.onOpenGeneratedDocument(item.id)}>Open</button></li>
          ))}
          {documents.files.map((file) => (
            <li key={`f-${file.id}`}><span>{file.original_name}</span><button type="button" className="step-fix-link" onClick={() => props.onDownloadAttachment(file)}>Download</button></li>
          ))}
          {documents.repository.map((item) => (
            <li key={`r-${item.id}`}><span>{item.title}</span><button type="button" className="step-fix-link" onClick={() => props.onOpenRepositoryDocument(item)}>Preview</button></li>
          ))}
        </ul>
        <label className="step-add" htmlFor="task-step-attach" style={{ display: "inline-block", marginTop: 6 }}>
          {props.attaching ? "Attaching…" : "+ Attach a document"}
        </label>
        <input
          id="task-step-attach"
          type="file"
          accept=".pdf,.doc,.docx,.txt,.md"
          disabled={props.attaching}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) props.onAttach(file);
            event.currentTarget.value = "";
          }}
        />
      </SidePanelSection>
    </>
  );

  const asks = [
    ["Purpose", task.task_purpose || task.description],
    ["Specific instructions", task.specific_instructions],
    ["Expected findings", task.expected_findings],
    ["Expected output", task.expected_output],
    ["Evidence required", task.evidence_required],
    ["Assignment area", task.assignment_section_title || task.assignment_part],
  ].filter(([, value]) => Boolean(value && String(value).trim())) as [string, string][];

  const participant = props.isManager || props.isOwner || props.isReviewer;

  const content: Record<TaskStepKey, ReactNode> = {
    work: (
      <>
        <section className="step-card" aria-label="What this task asks">
          <h2>What this task asks</h2>
          {asks.length ? (
            <div className="step-field-grid">
              {asks.map(([label, value]) => (
                <div key={label}><span>{label}</span><p className="step-text-block">{value}</p></div>
              ))}
            </div>
          ) : (
            <p className="step-text-block">Nothing has been written down yet about what this task asks.</p>
          )}
        </section>
        {props.slots.editDetails && (
          <details ref={detailsRef} className="step-card" open={detailsOpen} onToggle={(e) => setDetailsOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>Edit task details</summary>
            {props.slots.editDetails}
            <div style={{ marginTop: 10 }}>
              <button type="button" className="step-primary" title={whyDisabled(props.busy, [props.busy, "Please wait: the last action is still finishing."])} disabled={props.busy} onClick={props.onCommitDetails}>Save changes</button>
            </div>
          </details>
        )}
      </>
    ),
    draft: (
      <>
        {props.latestReview?.action === "TASK_REPORT_CHANGES_REQUESTED" && (
          <section className="step-card" aria-label="Review feedback">
            <h2>Changes requested</h2>
            <p className="step-text-block">{props.latestReview.comment || "The reviewer returned this report for revision."}</p>
          </section>
        )}
        {blockedTask && props.slots.reviewDecision}
        {participant ? props.slots.reportAccess : props.slots.readOnly}
      </>
    ),
    review: (
      <>
        {props.slots.lockedNotice}
        {props.isReviewer || props.isManager ? props.slots.reviewDecision : null}
        {!participant && props.slots.readOnly}
      </>
    ),
    finalise: (
      <>
        {props.slots.reviewDecision}
        {!participant && props.slots.readOnly}
      </>
    ),
    complete: (
      <section className="step-card" aria-label="Final record">
        <h2>Final task report</h2>
        {task.repository_document_title ? (
          <p className="step-text-block">Saved to the repository as “{task.repository_document_title}”.</p>
        ) : (
          <p className="step-text-block">The approved final report is complete.</p>
        )}
        <button type="button" className="step-secondary" onClick={props.onOpenSavedReport}>Open the final report</button>
      </section>
    ),
  };

  const deleteLocked = task.status === "Completed" || task.contribution_status !== "Draft";
  const headerActions = props.isManager ? (
    <details>
      <summary>Options</summary>
      <div>
        <button type="button" title={whyDisabled(props.busy, [props.busy, "Please wait: the last action is still finishing."])} disabled={props.busy} onClick={props.onArchive}>Archive task</button>
        <button
          type="button"
          className="danger"
          disabled={props.busy || deleteLocked}
          title={whyDisabled(props.busy || deleteLocked, [props.busy, "Please wait: the last action is still finishing."], [deleteLocked, "Only draft tasks that are not completed can be deleted."])}
          onClick={props.onRequestDelete}
        >
          Delete task
        </button>
      </div>
    </details>
  ) : undefined;

  const meta = [
    `Owner: ${task.owner_name || "not chosen"}`,
    `Reviewer: ${task.reviewer_name || "not chosen"}`,
    task.due_date ? `Due ${dateText(task.due_date)}` : "",
  ].filter(Boolean).join(" · ");

  return (
    <StepWorkspace
      className="task-step-workspace"
      crumbs={[
        { label: "Tasks", onClick: props.onClose },
        ...(props.assignmentTitle ? [{ label: props.assignmentTitle, onClick: props.onOpenAssignment }] : []),
        { label: task.title },
      ]}
      eyebrow={props.assignmentTitle ? `Task · in ${props.assignmentTitle}` : "Task"}
      title={task.title}
      meta={meta}
      flow={flow}
      selected={selected}
      onSelect={setSelected}
      next={{ ...next, title: nextTitle(flow.current, task, props), primary, detail }}
      onFix={onFix}
      side={side}
      toast={props.notice}
      headerActions={headerActions}
    >
      {content[selected]}
    </StepWorkspace>
  );
}

function nextTitle(step: TaskStepKey, task: ApiAssignmentTask, props: Props) {
  switch (step) {
    case "work":
      return !task.owner_id || !task.reviewer_id ? "Set up who does and reviews this task" : task.status === "Not Started" ? "Start the work" : "Continue the work";
    case "draft":
      return "Finish the draft and send it to your reviewer";
    case "review":
      return props.isReviewer ? "Review the submitted report" : "The report is with the reviewer";
    case "finalise":
      return "Generate the final task report";
    default:
      return "This task is complete";
  }
}
