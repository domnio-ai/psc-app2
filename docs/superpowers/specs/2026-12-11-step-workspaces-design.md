# Step workspaces for assignments, tasks and research — design

Date: 2026-12-11 · Branch: `claude/magical-heisenberg-9f52ca`, cut from `design/app2-psc-uwazi-style-2026-12-01` (6ad16ab). Not merged into the design branch unless the user says so.

Mockups the user approved: `.superpowers/brainstorm/1850-1796961914/content/` (`assignment-step-page.html`, `warnings-and-task.html`, `research-and-lists.html`).

## 1. Intent

PSC Kenya's Research Department finds the assignment, task and research screens too busy. It takes four screens to reach real work, and once there every page shows everything at once (counters, team, budget, activity, brief, Felix, access) with no single "what next". The user wants each record to **build up like a wizard**: one step at a time, always telling you the next thing to do, and warning you when you try to move on with something undone. They pointed at the task page's step bar (Work, Draft, Review, Finalise, Complete) as the right idea, and said it isn't what organises the page today.

Success: someone opening an assignment, task or research project sees where it stands and what to do next without reading the whole page, and can't silently skip something that matters.

## 2. Goals, non-goals, anti-goals

**Goals**
- Each assignment, task and research project opens on a **step page**: the title band, a step bar, the current step's content, one Next step card and a slim side panel.
- Each type gets **its own steps** (user's choice), including the setup steps (brief, team, plan) where today's clutter lives.
- **Warnings** before moving on: red items block, amber items only warn, and each one links to where it's fixed. Disabled buttons say why.
- **Fewer layers in**: the sidebar goes straight to the list, and a list row opens the record on its current step.
- Lists show **three counters** (Needs me, In progress, Overdue). Everything else goes under Filters.
- Creating an assignment or a task is a **short wizard** (3–4 steps, then check your answers) in the look of today's `ResearchCreationWizard`.
- Feedback: a short toast for saves. `WorkflowNextActionDialog` only for milestones (submitted, approved, published, closed).

**Non-goals**
- The live editors (task, assignment and research reports, minutes, memos) are not restructured. They're opened from the step that needs them, as today.
- No database changes and no new endpoints. The one server change: the existing list responses (assignments, tasks, research) gain a few computed counts, so that list rows can run the same step rules as the record page (user's choice, see 5.4). No permission changes: who can do what stays exactly as it is.
- Other modules (meetings, memos, repository, reviews & approvals, dashboard) aren't redesigned. The dashboard keeps its own cards.
- The Uwazi audit backlog items (see the shared notes) aren't fixed here, except where removing the old task overview removes them anyway.

**Anti-goals** (failure even if it works)
- A step bar that disagrees with the record's real status, for example showing Review while the report is still a draft.
- Hiding something a person needs in order to act, such as a reviewer's decision controls or returned-for-changes feedback.
- A warning or disabled button that doesn't say how to fix it.
- A popup that fades in the lower right (it gets missed, and Felix sits there).

## 3. Constraints

- React 19 + Vite. Express + Postgres backend; backend tests live under `backend/test/`. `src/App.tsx` (~16.5k lines) holds the state and the render branches for all three workspaces. Data is already loaded there (`assignmentTasks`, `assignmentFiles`, `assignmentHistory`, `selectedResearch`, `researchSources`, `researchReport`, `researchReportVersions`, the task workspace form and so on). The work lifts render branches out into components. It doesn't add fetching.
- PSC Uwazi theme (`src/psc-uwazi-theme.css`): green band with a gold stripe, Georgia titles, gold primary button, 8px corners, status tones `--uw-alert/warn/ok/info`. New CSS uses those tokens and is scoped to the new components.
- The existing governed status model (`src/modules/workflow/governedWorkflowModel.ts`) stays the source of truth for the later, status-driven steps (Review, Finalise, Complete/Close/Publish). The new rules **use** it and don't replace it.
- Deep links (notifications, `/assignments/:id/overview`, `/tasks/workspace?...`, research tab routes) must keep working. Old tab routes land on the matching step.
- Existing Playwright specs (`e2e/task-report.spec.ts`, `acceptance-task-reports.spec.ts`, `assignment-report.spec.ts`, `research-report.spec.ts`, and `e2e/support/task-report.ts`) drive today's UI, for example "Continue Work", "Start Task Report" and `article.standalone-task-row`. They are updated to the new flow and must pass.
- `src/components/whyDisabled.ts` already builds "why is this disabled" text. Reuse it.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | **Step state worked out from data the app already has.** Each type has a list of steps, each with red/amber rules over the loaded record. The current step is the first one whose red rules aren't met. The status-driven steps use the existing governed model. | Front-end only, with no migration. It can't drift from the data, because it *is* the data. There's no formal per-step sign-off record. |
| B | Save step progress on the server (table, migration, API, "Move on" records who and when). | Gives a sign-off and audit trail, but costs much more, and a saved step can disagree with the data (a reviewer removed after Team was marked done). Can be added later if PSC needs per-step audit. |
| C | Keep today's pages and put a step bar and Next step card on top. | The cheapest option, but the clutter stays, so it doesn't deliver the calm page that was approved. |

The user picked **A**.

## 5. The design (decided with the user)

### 5.1 The step page

The same frame for all three types (mockups 1, 3 and 4):

1. **Breadcrumb** (Assignments › assignment › task). This is the only "back"; there's no separate back button in the band.
2. **Title band**: eyebrow (type and reference), title, one meta line (lead or owner, reviewer, due date, days left). Status isn't repeated as a separate pill.
3. **Step bar**, fixed at the top of the content. Each step shows a number or ✓ and a one-line state: "Done", "You are here", or what unlocks it ("After the team", "When tasks are done"). Every step can be clicked. A future step opens under a "This step comes after …" line (see 5.3). A returned record (changes requested) or a blocked one (rejected) marks its step the way `GovernedWorkflowStrip` does today.
4. **Main column**: a **Next step card** (gold left edge) with a title, one line on what's missing, and **one** primary button. Below it is the content of the **selected step only**.
5. **Side panel** (about 250px, on the right, always visible; the user chose this over a drawer): the details that aren't the step's work, such as dates, priority, budget, purpose, supporting documents, discussion and recent activity (with "All activity ›"). Empty fields show "+ Add …" instead of "Not specified". Fields save as you edit and confirm with a short toast. There's no sticky "Save Task Details" button.

The **Next step card** is phrased for the viewer. When the next action belongs to someone else, it says so and has no primary button ("Waiting for Dr. Achieng Otieno to review"). It lists the current step's red and amber items in short form, so the warning dialog never comes as a surprise.

### 5.2 Warnings ("Before you move on")

Moving to the next step (the Next step card's button, or a step's own "Move on to …" button) runs the current step's checks. If anything is red or amber, a dialog opens (mockup 2):

- **Must be done first** (red): blocks. The move button is disabled with a reason (`whyDisabled`).
- **Worth checking** (amber): warns only. When only amber is left, the button reads **"Move on anyway"**.
- **Done** (green): what's already in place.
- Every red or amber line has a link to where it's fixed (open the task, open the side-panel field, open the evidence step…).
- "Stay on …" closes the dialog.

Status-changing actions that already exist (submit for review, approve, request changes, publish, finalise) keep their own confirmations and server checks. The step's red items are shown **before** them, and the button stays disabled with a reason while any red item is open.

### 5.3 Steps and rules per type

Rules are pure functions of the loaded record. In each list, ✕ = red (blocks) and ! = amber (warns). A step is **done** when its red rules are met **and**, for status-driven steps, the status says so. The **current step** is the first step that isn't done.

Settled after the builder check (my calls, flagged for the user):
- **Status wins.** If the status puts a record on a status-driven step (Report, Review, Close/Finalise/Publish), every earlier step counts as done, and any of their unmet red rules are shown as amber "gaps from earlier steps". The bar never shows a record behind its status. This matters for records created before this change.
- **The governed index ignores the viewed step.** `assignmentGovernedStageIndex` and `researchGovernedStageIndex` take the active tab today. The step functions call them without it, so the bar doesn't move when you click a step.
- **Future steps can be opened.** Clicking one shows its content under a line saying "This step comes after …, which isn't done yet". Actions there keep exactly today's permissions and server checks. This keeps work that's possible today possible, for example a lead drafting the assignment report before every task is approved, while the bar still shows the order. (This adjusts mockup 1, where future steps couldn't be clicked, to respect the "no permission changes" non-goal.)
- **Partial viewers.** Someone who can't see every task of an assignment (the task list is limited by `assignmentTaskScope`) gets the Tasks rules worked out from the assignment's summary counts (`task_count`, `completed_task_count`, `accepted_task_report_count`). Per-task rules they can't evaluate aren't shown to them.
- **"Report started" for a task** means the same signal `TaskReportAccessPanel` uses to choose "Continue" over "Start Task Report" (`hasContent` / `readySectionCount > 0`). It doesn't mean `contribution_status`, which is "Draft" from creation. So Work is done when its red rules are met, and Draft's "✕ report started" uses that signal.

**Assignment — Brief → Team → Tasks → Report → Review → Close**

| Step | Content | Rules | Done when |
|---|---|---|---|
| Brief | Title, description, objective, scope, instructions, expected output (read view; Edit opens the same fields) | ✕ title · ✕ objective or description · ! scope · ! expected output · ! due date | red met |
| Team | Lead and members; add member / member requests (today's controls) | ✕ a lead · ✕ at least one member besides the lead | red met |
| Tasks | Task list with each task's step dots; "+ New task" (wizard) | ✕ at least one task · ✕ every task has an owner and a reviewer · ✕ every task report approved (`contribution_status` Integrated or Accepted) · ! approved but not yet finalised (Integrated) · ! tasks finished after their due date | red met |
| Report | Final assignment report card, opening the live editor as today | ✕ report started | governed index ≥ 2 (submitted) |
| Review | Today's review panel and decision controls | n/a (status-driven) | governed index ≥ 3 |
| Close | Finalise and close, as today | n/a | governed index = 4 |

The mockup's "reviewer on the Team step" becomes "every task has a reviewer" on Tasks, because assignments have no reviewer of their own: reviewers belong to tasks.

**Task — Work → Draft → Review → Finalise → Complete**

| Step | Content | Rules | Done when |
|---|---|---|---|
| Work | What the task asks (purpose, instructions, expected findings/output, evidence required), supporting documents | ✕ owner · ✕ reviewer · ! purpose · ! expected output · ! due date | red met |
| Draft | Task report card ("Start/Continue Task Report" opens the live editor as today), returned-for-changes feedback | ✕ report started · ! no supporting documents | governed index ≥ 2 (submitted) |
| Review | For the reviewer: today's decision controls. For others: "waiting for …" | n/a | governed index ≥ 3 |
| Finalise | Generate the final task report (today's control) | n/a | governed index = 4 |
| Complete | The repository record link | n/a | n/a |

The Draft step's existing submit-time checks stay. If section completeness is cheaply known from data already loaded, add "! sections still empty"; otherwise leave it out. (Builder's call; don't add a fetch for it.)

**Research — Brief → Plan → Evidence → Report → Review → Publish**

| Step | Content (today's tab) | Rules | Done when |
|---|---|---|---|
| Brief | Research question, objectives, methodology summary (Overview / `ResearchBriefPanel`) | ✕ title · ✕ research question · ✕ objectives · ! methodology · ! end date | red met |
| Plan | Milestones, instruments, team and reviewers (Work) | ✕ lead · ✕ at least one reviewer · ! at least one milestone · ! oversight manager | red met |
| Evidence | Sources and linked repository documents (Resources / `ResearchEvidencePanel`) | ✕ at least one source or linked published document (same as `ResearchFinalisationPanel`'s blocker) · ! milestones still Pending | red met |
| Report | Live research report (Report) | ✕ report started | latest version Submitted or later |
| Review | Review and hand-off (Review) | n/a; Changes Requested or Rejected sends it back to Report and marks it returned | latest version Approved |
| Publish | `ResearchFinalisationPanel` | n/a | project status Completed |

Activity and Discussion move to the research side panel.

### 5.4 Lists and getting in

- `Assignments`, `Tasks` and `Research Repository` are removed from `SIDEBAR_DASHBOARD_SCREENS`, so the sidebar opens the list directly. The dashboard keeps its cards.
- Each list (mockup 5) has a band with the title and a "+ New …" button, three **counters** (Needs me · In progress · Overdue; clicking one filters), a search box with **Filters ▾** (status, type, year, archived, plus today's other filters), then rows. Each row shows the title, step dots with a few words ("Tasks · 3 of 4 approved") and a single status pill.
- **Needs me**: the record's current action is yours. For example, the current step has a red item you can fix, or a review is waiting on you. It uses the same rule functions that drive the Next step card.
- Opening a row lands on the current step.
- **List data (user's choice: "add a few counts").** The existing list queries in `backend/src/app.js` gain computed fields, so that rows run the **same** rule functions as the record page. There's no schema change. The suggested fields are below; the builder adds whatever else a rule needs and keeps each one to a count or status, never a nested list:
  - assignments: `tasks_without_owner_count`, `tasks_without_reviewer_count`, `task_reports_approved_count` (Integrated or Accepted), `task_reports_unfinalised_count` (Integrated), `late_task_count`, `has_lead`, `final_report_started`;
  - tasks: `report_started` (the same meaning as on the record page);
  - research: `latest_report_status`, `evidence_count` (sources plus linked published documents), `reviewer_count`, `pending_milestone_count`, `report_started`.
  The rule functions accept either the full record or a list row through a small "step facts" input type, so both pages share one implementation. Counts respect the viewer's scope exactly as the list rows do today.

### 5.5 Creation wizards

- **New assignment**: Brief → Team → Dates & priority → Check your answers → Create. It calls the same API as `AssignmentEditorModal` today and opens the new assignment on its next step.
- **New task** (from an assignment's Tasks step, and from the task list where creation is allowed today): What (title, purpose, expected output) → Who (owner, reviewer) → When (dates, priority) → Check → Create.
- **New research**: the existing `ResearchCreationWizard` stays as it is.
- The wizards share the research wizard's look: step header, why-disabled hints, and Back/Next.

### 5.6 Feedback

- Saves get a short toast near the top of the content, not in the lower-right corner.
- `WorkflowNextActionDialog` is used only for milestones: submitted, approved, returned, published or closed.
- The Next step card does the everyday guiding.

## 6. Left to the builder

- Component and file structure. Suggested: pure step definitions and rules in `src/modules/workflow/steps/` (`assignmentSteps.ts`, `taskSteps.ts`, `researchSteps.ts`, shared types), a `StepWorkspace` frame (band, bar, Next step card, side panel, Before-you-move-on dialog), and per-type step-content components that wrap the existing panels.
- How the selected step is put in the URL, as long as old routes and notification links still land correctly.
- Wording of individual rule messages, in the plain style of the mockups.
- Unit tests for the rule functions (Node 26 runs `.ts` directly: `node --test`). Playwright specs in `e2e/` for the step flow and the warnings, plus updated helpers and specs where the old UI was driven.
- Which of today's CSS files become dead once their markup goes. Remove only what is certainly unused.
- What the step frame looks like below 1100px wide (the side panel drops under the main column).
