# Step workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Assignments, tasks and research projects open on a calm step page: a step bar, the current step only, one Next step card, a side panel, and a "Before you move on" check. They are reached straight from the sidebar list and created through short wizards.

**Architecture:** Pure step rules per type (`src/modules/workflow/steps/`) take a small "facts" object built from either a full record or a list row, and return the step bar state, checks and the current step. A shared `StepWorkspace` frame renders that state. Today's panels are moved into it as step content. The list queries in `backend/src/app.js` gain a few computed counts, so the lists run the same rules. No schema change.

**Tech Stack:** React 19 + Vite + TypeScript; Express + Postgres (`backend/src/app.js`); Node 26 `node --test` (runs `.ts` directly) for the rule tests; Playwright (`e2e/`, isolated stack in `e2e/support/stack.ts`).

**Spec:** `docs/superpowers/specs/2026-12-11-step-workspaces-design.md` (approved 2026-12-11). Read it before any task. Mockups: `.superpowers/brainstorm/1850-1796961914/content/*.html` (local only).

## Global Constraints

- Branch `claude/magical-heisenberg-9f52ca` (cut from `design/app2-psc-uwazi-style-2026-12-01`). Commit per task. Never push, never merge.
- Step names, exactly: assignment `Brief, Team, Tasks, Report, Review, Close`; task `Work, Draft, Review, Finalise, Complete`; research `Brief, Plan, Evidence, Report, Review, Publish`.
- Red = `"block"`, amber = `"warn"`. Dialog headings, exactly: "Before you move on", "Must be done first", "Worth checking", "Done". Buttons: "Move on to {Step}", "Move on anyway", "Stay on {Step}".
- List counters, exactly: "Needs me", "In progress", "Overdue".
- Status wins: steps before the status-implied step are done, and their unmet block checks are carried as warn ("From an earlier step: …").
- Every step can be opened. A future step shows "This step comes after {previous}, which isn't done yet."
- No permission changes and no new endpoints. No database migrations. The live editors aren't restructured.
- Theme: use the `--psc-*` / `--uw-*` tokens from `src/psc-uwazi-theme.css`. The new CSS lives in `src/modules/workflow/steps/step-workspace.css`, scoped under `.step-workspace`.
- Disabled buttons get their reason from `whyDisabled` (`src/components/whyDisabled.ts`), shown as visible text under the button as well as in `title`.
- Saves show a toast at the top of the content (`role="status"`), never in the lower right. `WorkflowNextActionDialog` is used only after submit, approve, return (changes requested), publish and close.
- "Report started" (task) = a live `documents` row exists with `kind='task_report'` and `entity_id = task.id`, **or** any `contribution_*` text field is non-empty (older structured reports). The server computes it as `report_started` on every task row, and the record page and lists both read that field.
- `backend/test/` has ~174 source-text tests that read front-end files. After each task, run `npm --prefix backend test`. A test that fails because it asserts markup this plan deliberately removes is updated to assert the new markup protecting the same intent. It is never deleted while the behaviour still exists. Failures already in the baseline (Task 0) are left alone and listed in the final report.

## Review Focus

1. **Old records whose data breaks setup rules** (a submitted assignment with a task that has no reviewer; a published research project with no reviewer): they must show their status step, with the gap as warn. Tests: Task 2 `status wins`, Task 3 `legacy submitted`, Task 4 `legacy published`.
2. **Viewer who sees only some of an assignment's tasks**: the Tasks step uses summary counts, and per-task checks are hidden. Test: Task 3 `partial viewer`.
3. **Returned and rejected records** (changes requested; a blocked task; a rejected research report): the step goes back to Draft/Report, is marked returned or blocked, and the reviewer's comment is visible on that step. Tests: Task 2 `returned`, Task 4 `rejected`; e2e in Task 11.
4. **Someone who isn't the actor opens the record** (a member on an assignment; the owner while a review is pending): the Next step card says "Waiting for {name} …" with no primary button. Tests: Task 1 `nextAction for non-actor`; e2e in Task 11.
5. **Old deep links** (`/assignments/:id/overview|evidence|reports|activity`, `/assignments/:id/reports/:reportId/edit`, notification links to tasks and research): they land on the matching step and nothing breaks. e2e in Task 11 `legacy links`.

---

### Task 0: Baseline

**Files:** none.

- [ ] **Step 1:** Run `npm ci` and `npm --prefix backend ci` if `node_modules` is missing.
- [ ] **Step 2:** Run `npm --prefix backend test 2>&1 | tail -40` and save the failing test files to `docs/superpowers/plans/2026-12-11-step-workspaces-baseline.txt`.
- [ ] **Step 3:** Run `npm run build`; expected: success (note any existing errors in the same file).
- [ ] **Step 4:** Run `npx playwright test e2e/smoke.spec.ts e2e/task-report.spec.ts` and note pass/fail in the baseline file.
- [ ] **Step 5:** Commit the baseline file.

### Task 1: Step engine

**Files:**
- Create: `src/modules/workflow/steps/types.ts`, `src/modules/workflow/steps/engine.ts`
- Test: `src/modules/workflow/steps/engine.test.ts`

**Interfaces — Produces:**
```ts
export type CheckLevel = "block" | "warn";
export type StepFix = { step?: string; action?: string; label: string }; // action: an id the page maps to a handler, e.g. "edit-brief", "open-task:<id>"
export type StepCheck = { id: string; level: CheckLevel; ok: boolean; label: string; fix?: StepFix };
export type StepState = "done" | "current" | "upcoming";
export type StepDefinition<K extends string, F> = {
  key: K; label: string; unlockHint: string;          // unlockHint e.g. "After the team"
  checks: (facts: F) => StepCheck[];
  statusDone?: (facts: F) => boolean;                  // status-driven steps only
  actors: (facts: F) => string[];                      // user ids whose action this step waits on
  waitingLabel: (facts: F) => string;                  // "Waiting for Dr. A. Otieno to review"
};
export type StepView<K extends string> = { key: K; label: string; state: StepState; hint: string; checks: StepCheck[]; returned: boolean; blocked: boolean };
export type StepFlow<K extends string> = { steps: StepView<K>[]; current: K; carried: StepCheck[] };
export type NextAction = { title: string; missing: StepCheck[]; mine: boolean; waitingLabel: string | null };
export function deriveStepFlow<K extends string, F>(defs: StepDefinition<K, F>[], facts: F, opts: { statusStep: K | null; returned?: K | null; blocked?: K | null }): StepFlow<K>;
export function moveOnState(checks: StepCheck[]): { canMove: boolean; label: "move" | "anyway"; blocking: StepCheck[]; warnings: StepCheck[]; done: StepCheck[] };
export function nextActionFor<K extends string, F>(defs: StepDefinition<K, F>[], flow: StepFlow<K>, facts: F, viewerId: string): NextAction;
export function needsMe<K extends string, F>(defs: StepDefinition<K, F>[], flow: StepFlow<K>, facts: F, viewerId: string): boolean;
```
Rules: a step is done when all its block checks are ok **and** (`statusDone` is absent or returns true). Every step before `statusStep` is done regardless, and its failed block checks are copied into `carried` as warn, with the label prefixed "From an earlier step: ". `current` = the first step that isn't done (the last step if all are done). `hint` = "Done" | "You are here" | `unlockHint`. `needsMe` = the viewer is in the current step's `actors` and the step isn't the last step's done state.

- [ ] **Step 1: Write failing tests** in `engine.test.ts` (`node:test` + `node:assert/strict`) with a 3-step toy definition: `first not-done step is current`; `status wins: statusStep skips failed setup and carries them as warn with prefix`; `moveOnState: block → canMove false; only warn → label "anyway"; all ok → label "move"`; `nextAction for non-actor: mine false, waitingLabel set`; `needsMe true only for current-step actors`; `returned flag marks the named step`.
- [ ] **Step 2:** Run `node --test src/modules/workflow/steps/engine.test.ts`; expected: FAIL (module not found).
- [ ] **Step 3:** Implement `types.ts` and `engine.ts`.
- [ ] **Step 4:** Run again; expected: PASS. Add `"test:steps": "node --test src/modules/workflow/steps/*.test.ts"` to the root `package.json`.
- [ ] **Step 5:** Commit "Step engine: derive step bar, checks and next action from facts".

### Task 2: Task steps

**Files:** Create `src/modules/workflow/steps/taskSteps.ts`; test `taskSteps.test.ts`.

**Interfaces — Consumes:** Task 1. **Produces:**
```ts
export type TaskStepKey = "work" | "draft" | "review" | "finalise" | "complete";
export type TaskFacts = { ownerId: string|null; ownerName: string; reviewerId: string|null; reviewerName: string; purpose: string; expectedOutput: string; dueDate: string|null; reportStarted: boolean; supportingDocCount: number|null; taskStatus: string; contributionStatus: string; returned: boolean };
export function taskFacts(task: ApiAssignmentTask & { report_started?: boolean }, extra?: { supportingDocCount?: number; latestReviewAction?: string }): TaskFacts;
export const taskStepDefs: StepDefinition<TaskStepKey, TaskFacts>[];
export function taskFlow(f: TaskFacts): StepFlow<TaskStepKey>;   // statusStep from taskGovernedStageIndex, ignoring index 1 ("Draft" is the default)
```
The checks are exactly spec 5.3 (Task). Actors: work/draft → owner; review/finalise → reviewer; complete → none. `statusStep`: index 2 → "review", 3 → "finalise", 4 → "complete", else null. `taskStatus === "Blocked"` → blocked "draft". `returned` (latest review action `TASK_REPORT_CHANGES_REQUESTED`) → returned "draft". `supportingDocCount === null` skips the warn.

- [ ] **Step 1: Failing tests:** `new task with owner+reviewer → current draft`; `no reviewer → work current, block "Choose a reviewer"`; `status wins: Ready for Integration with no reviewer → current review, carried warn`; `returned → current draft, returned true`; `blocked → draft blocked`; `Accepted → all done, current complete`; `needsMe: owner on draft true, reviewer on draft false, reviewer on review true`.
- [ ] **Step 2:** Run `npm run test:steps`; expected FAIL. **Step 3:** Implement. **Step 4:** Expected PASS.
- [ ] **Step 5:** Commit "Task step rules".

### Task 3: Assignment steps

**Files:** Create `src/modules/workflow/steps/assignmentSteps.ts`; test `assignmentSteps.test.ts`.

**Produces:**
```ts
export type AssignmentStepKey = "brief" | "team" | "tasks" | "report" | "review" | "close";
export type AssignmentFacts = { title: string; objective: string; description: string; scope: string; expectedOutput: string; dueDate: string|null;
  leadIds: string[]; leadName: string; memberCount: number;            // members excluding leads
  taskCount: number; tasksWithoutOwner: number; tasksWithoutReviewer: number; taskReportsApproved: number; taskReportsUnfinalised: number; lateTaskCount: number;
  taskDetail: { id: string; title: string; ownerName: string; reviewerName: string; approved: boolean }[] | null; // null = partial viewer / list row
  finalReportStarted: boolean; status: string; workflowStatus: string; reviewerIds: string[]; reviewerName: string };
export function assignmentFacts(a: ApiAssignment & AssignmentListCounts, tasks: ApiAssignmentTask[] | null, extra?: { reviewerIds?: string[]; reviewerName?: string }): AssignmentFacts;
export const assignmentStepDefs: StepDefinition<AssignmentStepKey, AssignmentFacts>[];
export function assignmentFlow(f: AssignmentFacts): StepFlow<AssignmentStepKey>;
// statusStep from assignmentGovernedStageIndex(status, workflowStatus, 0, ""): 1 → "report" only if finalReportStarted, 2 → "review", 3 or 4 → "close"; close.statusDone = index 4
```
Checks are exactly spec 5.3 (Assignment). With `taskDetail` present, the Tasks checks name tasks and fix with `action: "open-task:<id>"`. With `taskDetail === null`, they use only the counts and give no per-task fix. Leads = members with `role === "Lead"`. Actors: brief–report and close → leadIds; review → reviewerIds. `assignmentGovernedStageIndex` is called with `reportCount 0` and `activeTab ""`, so the viewed step can't move the bar.

- [ ] **Step 1: Failing tests:** `empty brief → brief current, block title/objective`; `lead only → team current, block "Add at least one member"`; `two tasks, one unapproved → tasks current, block names the task`; `partial viewer: taskDetail null, counts 3 of 4 → block "1 task report not approved yet", no fix`; `legacy submitted: workflow "Submitted for review" + a task without reviewer → current review, carried warn`; `Integrated-only tasks → warn "approved but not yet finalised"`; `completed → current close done`.
- [ ] **Steps 2–4:** As in Task 2. **Step 5:** Commit "Assignment step rules".

### Task 4: Research steps

**Files:** Create `src/modules/workflow/steps/researchSteps.ts`; test `researchSteps.test.ts`.

**Produces:**
```ts
export type ResearchStepKey = "brief" | "plan" | "evidence" | "report" | "review" | "publish";
export type ResearchFacts = { title: string; question: string; objectives: string; methodology: string; endDate: string|null; leadId: string; leadName: string;
  reviewerIds: string[]; reviewerName: string; milestoneCount: number; pendingMilestones: number; oversightManagerId: string|null;
  evidenceCount: number; reportStarted: boolean; latestReportStatus: ResearchReportVersion["status"] | null; projectStatus: string };
export function researchFacts(p: ResearchProject & ResearchListCounts, extra?: { sources?: number; linkedDocs?: number; latestVersion?: ResearchReportVersion | null }): ResearchFacts;
export const researchStepDefs: StepDefinition<ResearchStepKey, ResearchFacts>[];
export function researchFlow(f: ResearchFacts): StepFlow<ResearchStepKey>;
```
Checks are exactly spec 5.3 (Research). Status step: Submitted → review; Approved → publish; projectStatus Completed → publish done. Changes Requested or Rejected → returned "report" (Rejected also sets blocked). Actors: brief–report → lead; review → reviewerIds; publish → reviewerIds (the recorded approver publishes).

- [ ] **Step 1: Failing tests:** `planning with question+objectives, no reviewer → plan current`; `no evidence → evidence current, block`; `legacy published with no reviewer → publish done, carried warn`; `rejected → report current, returned+blocked`; `approved → publish current, reviewer needsMe`.
- [ ] **Steps 2–4:** As before. **Step 5:** Commit "Research step rules".

### Task 5: List counts on the server

**Files:**
- Modify: `backend/src/app.js` (`GET /api/assignments` ~l.1439, `GET /api/tasks` ~l.1595, `GET /api/assignments/:id/tasks` ~l.1758, `GET /api/research` ~l.3888, `GET /api/research/:id` ~l.4016)
- Modify: `src/api.ts` (add the types below)
- Test: `backend/test/step-list-counts.integration.test.js` (use `createLiveTestDatabase`, `seedUsers`, `seedTask` from `backend/test/support/live-db.js`, like `meeting-attachments-postgres.integration.test.js`)

**Produces (in `src/api.ts`):**
```ts
export type AssignmentListCounts = { tasks_without_owner_count?: number; tasks_without_reviewer_count?: number; task_reports_approved_count?: number; task_reports_unfinalised_count?: number; late_task_count?: number; final_report_started?: boolean; awaiting_my_review?: boolean };
export type ResearchListCounts = { latest_report_status?: ResearchReportVersion["status"] | null; evidence_count?: number; report_started?: boolean };
// ApiAssignmentTask gains: report_started?: boolean
```
Each count is a correlated sub-select over rows the current query already scopes. Archived tasks are excluded. Approved = `contribution_status IN ('Integrated','Accepted')`. Late = a done task whose completed/updated date is after `due_date`, or an open task past `due_date`. `awaiting_my_review` = a pending `assignment_reviews` row for `req.user.id`. `evidence_count` = research_sources plus linked published repository documents (the same source `ResearchFinalisationPanel` counts).

- [ ] **Step 1: Failing test:** seed an assignment with two tasks (one without a reviewer, one Integrated); assert the `/api/assignments` row has `tasks_without_reviewer_count 1`, `task_reports_approved_count 1`, `task_reports_unfinalised_count 1`. Seed a `documents` task_report row; assert the `/api/tasks` row has `report_started true`. Seed a research project with one source and a Submitted version; assert `evidence_count 1` and `latest_report_status "Submitted"` on both list and detail.
- [ ] **Step 2:** `node --test backend/test/step-list-counts.integration.test.js` → FAIL. **Step 3:** Implement. **Step 4:** → PASS; then run `npm --prefix backend test`, with no new failures against the baseline.
- [ ] **Step 5:** Commit "List responses carry step counts".

### Task 6: StepWorkspace frame

**Files:** Create in `src/modules/workflow/steps/`: `StepWorkspace.tsx`, `StepBar.tsx`, `NextStepCard.tsx`, `SidePanel.tsx`, `MoveOnDialog.tsx`, `StepToast.tsx`, `step-workspace.css`. Remove the per-type step bars that this replaces only in the tasks that adopt the frame (7–9).

**Produces:**
```tsx
type StepWorkspaceProps<K extends string> = {
  crumbs: { label: string; onClick?: () => void }[]; eyebrow: string; title: string; meta: string;
  flow: StepFlow<K>; selected: K; onSelect: (k: K) => void;
  next: NextAction & { primary?: { label: string; onClick: () => void; disabledReason?: string } };
  onMoveOn?: () => void;            // opens MoveOnDialog for flow.current; omitted on status-driven steps
  onFix: (fix: StepFix) => void;
  side: ReactNode; toast: string; children: ReactNode; headerActions?: ReactNode };
export function StepWorkspace<K extends string>(p: StepWorkspaceProps<K>): JSX.Element;
export function SidePanelSection(p: { title: string; children?: ReactNode; emptyAddLabel?: string; onAdd?: () => void }): JSX.Element; // empty → "+ {emptyAddLabel}"
export function MoveOnDialog(p: { stepLabel: string; nextLabel: string; checks: StepCheck[]; onMove: () => void; onStay: () => void; onFix: (f: StepFix) => void }): JSX.Element;
export function useStepToast(): { toast: string; show: (msg: string) => void }; // clears after 3 s
```
Markup contract (the e2e tests rely on it): the step bar is `nav[aria-label="Steps"]` with one `button` per step, named "{label}, {hint}" and with `aria-current="step"` on the selected one. The Next step card is `section[aria-label="Next step"]`. The dialog is `role="dialog"` named "Before you move on". The side panel is `aside[aria-label="Details"]`. The future-step note is `p.step-upcoming-note`. Below 1100px the side panel stacks under the main column.

- [ ] **Step 1:** Build the components to the contract, matching mockups 1–3 (band, gold stripe, Georgia titles, gold primary, 250px side panel).
- [ ] **Step 2:** Run `npm run build`; expected: success.
- [ ] **Step 3:** Commit "StepWorkspace frame".
(Behaviour is covered by the Task 11 e2e tests.)

### Task 7: Task workspace on the step frame

**Files:**
- Modify: `src/App.tsx` task workspace render (`<TaskWorkspaceEntry … header=…>` ~l.15868–16376), `src/modules/tasks/TaskWorkspaceEntry.tsx`
- Create: `src/modules/tasks/steps/TaskStepContent.tsx` (one component per step: `TaskWorkStep`, `TaskDraftStep`, `TaskReviewStep`, `TaskFinaliseStep`, `TaskCompleteStep`), `src/modules/tasks/steps/TaskSidePanel.tsx`
- Modify: `e2e/support/task-report.ts` (open the task from the list, then "Start/Continue Task Report" on the Draft step)

**Consumes:** `taskFacts`, `taskFlow` (Task 2), `StepWorkspace` (Task 6).

Moves: the dark header with Work/Documents/Task Admin menus → breadcrumb, band and side panel (Documents → side panel "Supporting documents"; Task Admin actions such as reassign/delete → `headerActions` "Options" menu, with the same permission gates). The "Task overview" six boxes and the owner/dates row → Work step (filled fields) plus the side panel (output, priority, due, purpose; empty fields as "+ Add …"). `TaskReportAccessPanel` → Draft step. `TaskReviewDecisionPanel` → Review step. Finalise control → Finalise step. Repository record link → Complete step. `TaskWorkflowStatusPanel`'s notice text becomes the Next step card's title/detail; returned feedback stays on the Draft step. The sticky "Save Task Details" footer (`TaskWorkspaceFooter`) is removed: side-panel fields call the existing save handler on blur and show the toast "Saved".

- [ ] **Step 1:** Restructure as above. The selected step defaults to `flow.current` when the task opens.
- [ ] **Step 2:** `npm run build` → success; `npm --prefix backend test` → update the source-text tests broken by the removed task header/overview/footer (see Global Constraints).
- [ ] **Step 3:** `npx playwright test e2e/task-report.spec.ts e2e/acceptance-task-reports.spec.ts` → PASS after the helper update.
- [ ] **Step 4:** Commit "Task workspace on the step page".

### Task 8: Assignment workspace on the step frame

**Files:**
- Modify: `src/App.tsx` assignment workspace render (`AssignmentWorkspaceEntry`, `AssignmentOverview` ~l.15591), the URL sync at ~l.2742–2749 and `openAssignmentDetails` ~l.3816, the deep-link effect at ~l.3962
- Modify: `src/modules/assignments/AssignmentWorkspaceEntry.tsx`; retire `AssignmentWorkflowGuide.tsx` from use
- Create: `src/modules/assignments/steps/AssignmentStepContent.tsx` (`Brief`, `Team`, `Tasks`, `Report`, `Review`, `Close` step components), `src/modules/assignments/steps/AssignmentSidePanel.tsx`

URLs: `/assignments/:id/{brief|team|tasks|report|review|close}`. Legacy: `overview` → current step; `evidence` → brief (documents list on Brief, also in the side panel); `reports` → report; `activity` → current step with the activity sheet open; `/reports/:reportId/edit` still opens the editor. Content: Brief = brief fields (read view + Edit via the existing editor modal); Team = team list + member requests; Tasks = `AssignmentTasksPanel` rows with task step dots (`taskFlow` per row) and "+ New task" (Task 10's wizard; until then the existing dialog); Report = `AssignmentReportsPanel`; Review = `AssignmentReviewPanel`; Close = finalise/close controls. Side panel: dates, priority, budget, Felix advice link, access, recent activity ("All activity ›" opens `AssignmentActivityPanel` in a sheet). The four counters and "Recent activity" block on the overview go. "Move on to {next}" on Brief, Team and Tasks opens `MoveOnDialog` and selects the next step on move.

- [ ] **Step 1:** Restructure. **Step 2:** `npm run build`; `npm --prefix backend test`, updating source-text tests as per Global Constraints. **Step 3:** `npx playwright test e2e/assignment-report.spec.ts` → PASS (update its navigation if it used tabs). **Step 4:** Commit "Assignment workspace on the step page".

### Task 9: Research workspace on the step frame

**Files:**
- Modify: `src/App.tsx` research render (`ResearchProjectWorkspaceEntry` ~l.14193–14912), `researchNextAction` (~l.8364, delete it), `src/modules/research/ResearchProjectWorkspaceEntry.tsx`; retire `ResearchWorkspaceShell.Navigation`
- Create: `src/modules/research/steps/ResearchStepContent.tsx`, `src/modules/research/steps/ResearchSidePanel.tsx`

Mapping: Brief ← `ResearchBriefPanel` (+ the Overview home's brief parts); Plan ← `ResearchWorkPlanPanel` + `ResearchTeamPanel` (+ instruments); Evidence ← `ResearchEvidencePanel` + `ResearchReferencePanel`; Report ← `LiveResearchReport` / `ResearchReportBuilderPanel` / `ResearchReportLockedPanel`; Review ← `ResearchReviewHandoffPanel`; Publish ← `ResearchFinalisationPanel`. Side panel: team, linked assignments (`ResearchRelatedAssignmentsPanel`), discussion (`ResearchDiscussionPanel`, opened in a sheet), activity. Keep `researchTab` state as the selected step's internal key so existing deep links keep working: old tab `Overview`→current, `Work`→plan, `Resources`→evidence, `Report`→report, `Review`→review, `Activity`→current step with the activity sheet open.

- [ ] **Step 1:** Restructure. **Step 2:** Build + backend tests (update source-text tests as allowed). **Step 3:** `npx playwright test e2e/research-report.spec.ts` → PASS. **Step 4:** Commit "Research workspace on the step page".

### Task 10: Lists, sidebar, wizards, feedback

**Files:**
- Modify: `src/App.tsx` `SIDEBAR_DASHBOARD_SCREENS` (l.510: remove `'Assignments','Tasks','Research Repository'`); the list renders (`AssignmentsPortfolio`/`AssignmentsCommandCentre`, `TasksWorkspaceEntry` ~l.12350, `ResearchWorkspaceEntry` ~l.12184 / `ResearchPortfolioSummary`)
- Create: `src/modules/workflow/steps/RecordList.tsx` (band + "+ New …", `ListCounters`, search + `Filters ▾` disclosure, rows with `StepDots`), `src/modules/workflow/steps/WizardShell.tsx` (extracted from `ResearchCreationWizard`'s step header, why-disabled hints and Back/Next; `ResearchCreationWizard` switches to it with no visible change), `src/modules/assignments/AssignmentCreationWizard.tsx`, `src/modules/tasks/TaskCreationWizard.tsx`
- Test: `src/modules/workflow/steps/listCounters.test.ts`

**Produces:** `export function listCounters<T>(rows: T[], flowOf: (r: T) => { flow: StepFlow<string>; needsMe: boolean; overdue: boolean }): { needsMe: number; inProgress: number; overdue: number }`. In progress = not done and not needsMe. Overdue = past due and not done; it can overlap the other two.

Wizards (spec 5.5): assignment = Brief → Team → Dates & priority → Check your answers → "Create assignment" (the same `api` call as `AssignmentEditorModal` create; editing still uses the modal). Task = What → Who → When → Check → "Create task" (the same call as today's task dialog). After creating, open the new record on its current step and show the toast "Created". Milestone dialogs: check every `setWorkflowDecision` call site; keep it only for submit/approve/return/publish/close and replace the rest with the toast.

- [ ] **Step 1: Failing test** `listCounters` (3 rows: one needsMe, one in progress overdue, one done → `{needsMe:1, inProgress:1, overdue:1}`). **Step 2:** FAIL. **Step 3:** Implement everything above. **Step 4:** test PASS; `npm run build`; `npm --prefix backend test` (update the dashboard drill-down source-text tests that assert those three screens). **Step 5:** Commit "Lists straight from the sidebar, three counters, creation wizards".

### Task 11: Browser tests for the step flow and warnings

**Files:** Create `e2e/step-workspaces.spec.ts` (+ `e2e/support/steps.ts` for seeding with `pg`, following `task-report.spec.ts`).

Tests (each signs in with `loginAs`; viewport 1440×900):
- `sidebar opens the assignments list with three counters`: click "Assignments" in the sidebar → the URL is `/assignments`, the counters "Needs me", "In progress" and "Overdue" are visible, and there's no "Open full workspace".
- `assignment opens on its current step`: seed an assignment with a lead and no members → opening the row lands on Team with `aria-current="step"`, and the Next step card mentions adding a member.
- `move on is blocked by a red item`: assignment on Tasks with one unapproved task → "Move on to Report" → dialog "Before you move on" lists the task under "Must be done first", "Move on to Report" is disabled with a visible reason, and "Open task ›" opens that task.
- `amber only → Move on anyway`: all tasks Integrated (not Accepted) → the dialog shows "Worth checking" and "Move on anyway" selects Report.
- `task: no reviewer blocks Work`: seed a task without a reviewer → Work step, with the Next step card's primary disabled with a reason.
- `task: owner waits during review`: a Ready-for-Integration task opened as the owner → Review step, "Waiting for …", no primary button; the same task as the reviewer → decision controls visible.
- `returned task goes back to Draft with feedback`: latest review action changes requested → Draft is current, marked returned, and the comment is visible.
- `research future step can be opened`: research on Evidence → click Report → `p.step-upcoming-note` reads "This step comes after Evidence, which isn't done yet."
- `legacy links`: `/assignments/:id/overview` → the current step; `/assignments/:id/reports` → the Report step.
- `create assignment wizard`: "+ New assignment" → fill each step → "Check your answers" shows the values → "Create assignment" → lands on the new assignment with the toast "Created".

- [ ] **Step 1:** Write the spec. **Step 2:** `npx playwright test e2e/step-workspaces.spec.ts` → fix the code (not the tests) until PASS. **Step 3:** Run the whole suite: `npx playwright test` → PASS, apart from baseline failures; `npm run test:steps` → PASS; `npm --prefix backend test` → no new failures against the baseline; `npm run build` → success.
- [ ] **Step 4:** Commit "Browser tests: step workspaces and warnings".
