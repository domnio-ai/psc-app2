# App2 Repository Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split `src/App.tsx` and `backend/src/app.js` into per-area files, put every stylesheet beside its owner on one semantic token layer, add a shared zod package, and tidy the docs. Every stage ships on its own with the existing tests green.

**Architecture:**
- Moves are text-preserving. A `readSource(name)` test helper and one map file decouple the
  ~220 source-matching tests from file paths.
- The back end follows the existing `register<Area>Routes(app, deps)` pattern.
- In the front end, `App()` state moves into per-area hooks and JSX into per-area page
  components, keeping the same identifiers.
- CSS is first colocated with a byte-for-byte build check, then moved onto semantic tokens that
  eight theme files remap.

**Tech Stack:** React 19, Vite 7, TypeScript 5.9; Node + Express 5 (ESM, plain JS); PostgreSQL; zod 4; `node --test`; Playwright (from live documents); GitHub Actions; Docker Compose + nginx. On Windows, use `npm.cmd` / `npx.cmd`.

**Spec:** [docs/superpowers/specs/2026-12-07-app2-repository-restructure-design.md](../specs/2026-12-07-app2-repository-restructure-design.md)

**Status:** approved by the user on 7 Dec 2026; execution method: subagent-driven (superpowers:subagent-driven-development). Not started: blocked until `feature/live-documents-plan-1` merges (Task 0.1).

## Global Constraints

- **No stage starts until `feature/live-documents-plan-1` has merged into `design/app2-psc-uwazi-style-2026-12-01`.** Task 0.1 enforces it.
- PRs target `design/app2-psc-uwazi-style-2026-12-01`. Never push, merge or open a PR without the user's go-ahead.
- One PR per task unless the task says otherwise. Each PR is green on the workflow from Task 0.2: `npm run build`, backend `npm run check` and `npm test`, and Playwright smoke.
- Move stages (1–6, 8) produce no visible change. Moved code text is byte-identical apart from import lines and indentation changes the task names explicitly.
- No test is deleted or weakened. Tests may change only (a) to go through `readSource`, or (b) where Stage 7 tokenises a colour they pin, with the change listed in the commit message.
- Express registration order is preserved exactly; the final 404 and error handlers stay last.
- Keep the folder name `src/modules/<area>`. Do not add `src/features`.
- Themes: eight files (`executive-gold`, `gold-grey`, `sage-ivory`, `light`, `dark`, `navy-blue`, `low-contrast-navy`, `psc-slate`); "System" resolves to `light` or `dark`. All eight themes share the Executive Gold layout.
- Contrast thresholds: text pairs ≥ 4.5:1; borders and focus ring ≥ 3:1 (WCAG 2.2).
- `APP2_PROTECTED_MODULES.json`, `APP2_FEATURE_CONTRACTS.md` and `README.md` stay at the repository root.
- Do not introduce React Router, TanStack, Radix or other UI libraries. Do not move the web app to `apps/web`.
- No new dev dependency except where a task names it (`@psc-app2/shared`; Style Dictionary only in Stage 9).

## Review Focus

1. **A test that regex-matches across two areas that end up in different files.** The map must
   join those files in source order, so the test still passes for the same reason. Task 2.1
   pins the order behaviour, and the per-area recipes (Tasks 4.3, 5.3) require a check that
   the test still matches at the same place, not just somewhere.
2. **Express middleware order after the split.** `app.use('/api/assignments/:id', …)` and
   `app.use('/api/research/:id', requireResearchProjectAccess)` must still run before every
   handler under those paths, and unknown `/api/*` paths must still return the JSON 404.
   Task 4.2 adds a route-order test.
3. **Lazy-loaded screens.** CalendarView, Meetings, Messages, Notice Board, Notification Center,
   Leave, Staff Training and AI chat must still load their CSS on demand and not up front.
   Task 6.1's comparison pairs CSS by chunk, so a lazy stylesheet pulled into the main bundle
   fails it.
4. **Saved preferences for "System" and every theme survive the shared enum.** A user whose
   stored `theme_mode` is any of the nine values must still load and save settings. Task 8.2
   adds a round-trip test over all nine values.
5. **Docker production build after workspaces.** Both images must build from a clean checkout
   with only committed files, and the web image must not contain backend dependencies.
   Task 8.3 checks this.

---

## Stage 0 — Gate, CI and baseline

### Task 0.1: Gate on live documents and record the baseline

**Files:**
- Create: `docs/superpowers/plans/restructure-baseline.md`

- [ ] **Step 1: Check the gate.** Run `git fetch && git merge-base --is-ancestor origin/feature/live-documents-plan-1 origin/design/app2-psc-uwazi-style-2026-12-01`. Expected: exit code 0. If it is non-zero, **stop and tell the user**. Do nothing else in this plan.
- [ ] **Step 2: Branch.** Create `restructure/stage-0` from the up-to-date base branch.
- [ ] **Step 3: Record the baseline.** Fill in `restructure-baseline.md` with:
  - the backend test count (`npm test` in `backend/`, the `# tests` and `# pass` lines);
  - the Playwright smoke result;
  - `wc -l src/App.tsx backend/src/app.js`;
  - the number of CSS files directly in `src/`;
  - the `data-theme` selector count, hex count and `rgb(a)(` count across `src/**/*.css`;
  - the hex count in `src/**/*.tsx`;
  - the list of files in `dist/assets/*.css` after `npm run build`.

  Today's reference values are 16,586 / 9,142 lines, 97 files, 1,902 / ≈5,429 / ≈1,479 and 61.
- [ ] **Step 4: Commit.** `docs: record restructure baseline`.

### Task 0.2: PR workflow for the base branch

**Files:**
- Create: `.github/workflows/app2-ci.yml`

- [ ] **Step 1: Write the workflow.**
  - Trigger: `pull_request` to `design/app2-psc-uwazi-style-2026-12-01`, plus `workflow_dispatch`.
  - `permissions: contents: read`.
  - One job named `verify`, with the Postgres 17 service, `DATABASE_URL` and `JWT_SECRET` env
    block copied from `research-milestone-task-verification.yml`, and Node 22.
  - Steps:
    1. `npm ci`, then `npm run build`.
    2. In `backend/`: `npm ci`, `npm run check`, `npm test`.
    3. `npx playwright install --with-deps chromium`, then `npm run e2e`.
  - Pin actions by SHA, as the existing workflows do.
- [ ] **Step 2: Verify.** Push the branch only with the user's go-ahead and open a draft PR. Expected: `verify` passes. Without a go-ahead, run the same commands locally and note in the PR text that CI has not run yet.
- [ ] **Step 3: Commit.** `ci: build, backend tests and smoke on PRs into the base branch`.

## Stage 1 — Documents

### Task 1.1: Move loose documents into `docs/`

**Files:**
- Move: `ADMIN_GUIDE.md`, `DEPLOYMENT.md`, `HOST_DEPLOYMENT.md` → `docs/operations/`; `PATCH_NOTES.md` → `docs/history/`
- Move: `docs/FELIX_*.md` → `docs/felix/`; `docs/APP2_*_PLAN_*.md`, `docs/APP2_*_AUDIT_*.md`, `docs/APP2_*_REPORT_*.md`, `docs/APP2_EDITOR_SAVING_ARCHITECTURE_RESEARCH_2026-12-07.md`, `docs/reporting-management-design.md` → `docs/plans/`
- Keep at root: `README.md`, `APP2_PROTECTED_MODULES.json`, `APP2_FEATURE_CONTRACTS.md`
- Modify: `README.md` (add a "Where things live" section), plus every Markdown file linking to a moved file
- Test: `backend/test/docs-layout.test.js`

- [ ] **Step 1: Write the failing test** `docs-layout.test.js`:
  - `test('root holds only README and guard files among Markdown/JSON docs')`: the `*.md` files
    at the root equal `['APP2_FEATURE_CONTRACTS.md', 'README.md']`.
  - `test('no Markdown link points at a missing file')`: for every relative `](…​.md)` link in
    `*.md` and `docs/**/*.md`, the target exists.
- [ ] **Step 2: Run it.** `node --test backend/test/docs-layout.test.js` from the root. Expected: FAIL. The first test lists the four root docs.
- [ ] **Step 3: Move the files.** Use `git mv`, then fix links (including the "Related" links in `docs/superpowers/specs/*` and `docs/superpowers/plans/*`). Check `grep -rn "ADMIN_GUIDE\|DEPLOYMENT.md\|PATCH_NOTES" --include=*.{ps1,bat,js,mjs,yml,py}` returns no stale paths.
- [ ] **Step 4: Run.** The new test passes; the full `npm test` count equals the baseline + 2.
- [ ] **Step 5: Commit.** `docs: move loose documents into docs/`.

## Stage 2 — Source-map test helper

### Task 2.1: `readSource` and the map

**Files:**
- Create: `backend/test/support/source-map.js`
- Test: `backend/test/source-map.test.js`

**Interfaces:**
- Produces:
  - `export const repoRoot: string`: the repository root, also when cwd is `backend/`.
  - `export const SOURCES: Record<string, string[]>`.
  - `export function readSource(name: string): string`: reads each path in `SOURCES[name]` as
    UTF-8 and joins the texts with `'\n'` in map order. It throws `Error('Unknown source name: <name>')`
    if the name is missing.
  - Name scheme: `web:<x>` for `src/` TS/TSX, `css:<x>` for stylesheets, `api:<x>` for
    `backend/src` JS, `sql:<x>` for SQL, `repo:<x>` for other root files (e.g.
    `repo:protected-modules` → `APP2_PROTECTED_MODULES.json`).

- [ ] **Step 1: Write the failing test.**
  - `test('every mapped path exists')`.
  - `test('readSource joins files in map order')`: with a temporary entry
    `SOURCES['test:pair'] = ['backend/test/support/source-map.js', 'package.json']`,
    `readSource('test:pair').indexOf('readSource') < readSource('test:pair').indexOf('"name"')`.
    Delete the entry afterwards.
  - `test('unknown names throw')`: `assert.throws(() => readSource('nope'), /Unknown source name: nope/)`.
- [ ] **Step 2: Run it.** Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `source-map.js`. Resolve `repoRoot` the way `research-workspace-tab-isolation-v2.test.js` does. Start `SOURCES` empty; Task 2.2 fills it.
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit.** `test: add readSource helper and source map`.

### Task 2.2: Route every source-reading test through `readSource`

**Files:**
- Create: `scripts/restructure/convert-test-reads.mjs` (one-off codemod, kept for reference)
- Modify: about 220 files in `backend/test/*.test.js` and `tests/meeting-minutes-universal-builder-r2.test.mjs`
- Modify: `backend/test/support/source-map.js` (fills `SOURCES`)
- Test: `backend/test/source-map.test.js` (adds the guard tests)

- [ ] **Step 1: Write the failing guard tests.**
  - `test('no test reads product source by path')`: for every `*.test.js` and `*.test.mjs` under
    `backend/test` and `tests` (excluding `support/`), strip lines that start with `import ` and
    `await import(` expressions. Then assert that no string or template literal matches
    `/(?:^|[\/'"`])(?:\.\.\/)*(?:src|backend\/src)\/[\w./-]+\.(?:tsx?|jsx?|css|sql)/`. Also assert
    there are no bare `'App.tsx'`, `'app.js'`, `'users.css'` literals passed to a read helper.
  - `test('every source name is used')`: each key of `SOURCES` appears as `readSource('<key>')`
    in at least one test file.
- [ ] **Step 2: Run it.** Expected: FAIL, listing about 220 offending files.
- [ ] **Step 3: Write and run the codemod.** It handles the common shapes:
  - `fs.readFileSync('<path>', …)`;
  - `read('<path>')` / `read("<path>")` with any local `read`;
  - `path.join(root, '<path>')`;
  - `` `${root}/<path>` ``;
  - `new URL('../../src/…', import.meta.url)`.

  It rewrites each to `readSource('<name>')`, adds `import {readSource} from './support/source-map.js'`,
  and registers `<name>` → `[<normalised repo path>]` in `SOURCES`. Names come from the path:
  - `src/App.tsx` → `web:app`;
  - `backend/src/app.js` → `api:app`;
  - `backend/src/schema.sql` → `sql:schema`;
  - otherwise the file stem with the folder (`src/modules/report-builder/styles/report-builder.css`
    → `css:report-builder/report-builder`).

  Fix the leftovers the guard lists by hand. **Do not change any regex.**
- [ ] **Step 4: Run** `npm test` in `backend/`. Expected: same pass count as the baseline + the new tests, 0 failures. Run `node --test tests/*.test.mjs` from the root too.
- [ ] **Step 5: Commit.** `test: read product source through the source map` (one commit; the codemod and its result together).

## Stage 3 — Path alias

### Task 3.1: `@` → `src`

**Files:**
- Modify: `vite.config.ts` (`resolve.alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }`)
- Modify: `tsconfig.json` (`"baseUrl": "."`, `"paths": { "@/*": ["src/*"] }`)
- Modify: `src/main.tsx` (one import switched to `@/…` as the proof)
- Test: `backend/test/path-alias.test.js`

- [ ] **Step 1: Write the failing test.** `test('vite and tsconfig agree on @ alias')`: `readSource('repo:vite-config')` matches `/'@':/`, and `JSON.parse(readSource('repo:tsconfig')).compilerOptions.paths['@/*']` deep-equals `['src/*']`. Add both names to `SOURCES`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the two config changes and the one import.**
- [ ] **Step 4: Verify.** The test passes, and `npm run build` succeeds.
- [ ] **Step 5: Commit.** `build: add @ path alias for src`.

## Stage 4 — Back end into route modules

### Task 4.1: Guard upgrade for the new folders

**Files:**
- Modify: `APP2_PROTECTED_MODULES.json` (`version` 6; `shared_files` gains folder entries `backend/src/routes/`, `backend/src/lib/`, `backend/src/access/`, `src/app/`, `src/shared/` with policy `guarded-shared`)
- Modify: `scripts/guard/Verify-App2-Regression.ps1:90` (run `node --check` on every `*.js` under `backend/src`)
- Modify: `scripts/guard/App2Guard.Common.ps1` only if it enumerates `shared_files` paths as files (it must accept a trailing `/` as a folder)
- Modify: `backend/package.json` `check` → `node scripts/check-syntax.mjs`
- Create: `backend/scripts/check-syntax.mjs` (runs `node --check` on every `src/**/*.js`; exits non-zero on the first failure)
- Test: `backend/test/report-draft-persistence-lock-v1.test.js` (existing manifest test: update its expectations for version 6 and the new entries)

- [ ] **Step 1: Update the manifest test first.** Expected: FAIL.
- [ ] **Step 2: Update the manifest, the guard scripts and the `check` script.**
- [ ] **Step 3: Verify.** `npm test` passes. `npm run check` passes. `powershell -File scripts/guard/Verify-App2-Regression.ps1` runs without errors on a clean tree.
- [ ] **Step 4: Commit.** `guard: cover route, lib, access, app and shared folders (manifest v6)`. **Ask the user to approve this PR before any Task 4.3 PR.** It is the single guard sign-off for Stages 4–5.

### Task 4.2: Extract shared helpers and access checks; route-order test

**Files:**
- Create: `backend/src/lib/validation.js`: `validate`, `governedDate`, `fail` and any other helper defined at the top level of `app.js` and used by two or more areas.
- Create: `backend/src/access/records.js`: `canAccessAssignment`, `canAccessResearch`, `canEditResearch`, `canManageResearch` (if defined in `app.js`), `loadGeneratedDocumentAccess`, `requireResearchProjectAccess`.
- Modify: `backend/src/app.js` (delete the moved definitions; import them)
- Modify: `backend/test/support/source-map.js`: `api:app` becomes `['backend/src/lib/validation.js', 'backend/src/access/records.js', 'backend/src/app.js']`, in that order, until tests are narrowed.
- Test: `backend/test/route-order.test.js`

**Interfaces:**
- Produces: named exports with the same names and signatures as today's definitions in `app.js`. Later route modules import them directly, or receive them through `deps` exactly as the existing `register*` calls do.

- [ ] **Step 1: Write the failing route-order test.** Import `app` from `backend/src/app.js` and walk `app.router.stack` (Express 5).
  - `test('path-scoped middleware precedes its handlers')`: the first layer matching `/api/assignments/:id` is the `app.use` middleware. The same holds for `/api/research/:id`.
  - `test('404 handler is the last non-error layer')`.
  - `test('route list snapshot')`: the ordered list of `METHOD path` strings equals
    `backend/test/support/route-order.snapshot.json`. Generate the snapshot once from the
    current `app.js` before any move, and commit it. Moves must not change it.

  The test must not open a database. If importing `app.js` connects at import time, stub
  `DATABASE_URL` the way `startup-side-effects-gates.test.js` does.
- [ ] **Step 2: Run.** The snapshot test passes against the unmodified `app.js` (it is the baseline). Then move the helpers.
- [ ] **Step 3: Move the helpers verbatim.**
- [ ] **Step 4: Verify.** `npm run check`, `npm test` (including the route-order test) and smoke all pass.
- [ ] **Step 5: Commit.** `refactor(api): move shared helpers and access checks out of app.js`.

### Task 4.3: One route module per area (repeat per row, one PR each)

Recipe for area `<area>` (file `backend/src/routes/<area>.js`, function `register<Area>Routes`):

**Files:**
- Create: `backend/src/routes/<area>.js`, exporting `register<Area>Routes(app, deps)`.
- Modify: `backend/src/app.js`. Delete the area's handlers. At the position of the area's first
  handler, add `register<Area>Routes(app, {…deps})`. If an area's handlers are interleaved with
  another area's, split the area into numbered parts (`register<Area>RoutesPart1`, …) to keep
  the order. The route-order snapshot decides.
- Modify: `backend/test/support/source-map.js`. Add `api:<area>` → `['backend/src/routes/<area>.js']`.
  Re-point each test whose regexes now match only inside that file from `api:app` to
  `api:<area>`. A test that also needs other text keeps `api:app`, which lists all files in
  registration order.
- Test: existing tests and `route-order.test.js`.

- [ ] **Step 1: Run the tests and the route-order snapshot. They are green before you move anything.**
- [ ] **Step 2: Move the handlers verbatim**, including path-scoped `app.use` middleware for the area, as the first statements in the function. Import the helpers from `lib/` and `access/`.
- [ ] **Step 3: Update the map.** For each re-pointed test, confirm the match is at the same text as before. Run `node -e` with the regex against the old `api:app` text, compare the matched substring, and paste the before and after match counts in the PR description.
- [ ] **Step 4: Verify.** `npm run check`, `npm test` (snapshot unchanged) and Playwright smoke all pass.
- [ ] **Step 5: Commit.** `refactor(api): move <area> routes into routes/<area>.js`.

Areas, smallest first (handler counts from `/api/<prefix>`):

| # | File | Prefixes | Function |
|---|---|---|---|
| a | `health.js` | `health` | `registerHealthRoutes` |
| b | `pulse.js` | `pulse` | `registerPulseRoutes` |
| c | `audit-logs.js` | `audit-logs`, `reader-copy-events` | `registerAuditLogRoutes` |
| d | `attachments.js` | `attachments` | `registerAttachmentRoutes` |
| e | `analytics.js` | `analytics`, `dashboard` | `registerAnalyticsRoutes` |
| f | `calendar.js` | `calendar` | `registerCalendarRoutes` |
| g | `tasks.js` | `tasks`, `task-reviews`, `task-requests`, `task-request-assignments` | `registerTaskRoutes` |
| h | `users.js` | `users` | `registerUserRoutes` |
| i | `notifications.js` | `notifications`, `internal-email` | `registerNotificationRoutes` |
| j | `settings.js` | `settings` (holds `preferenceSchema`) | `registerSettingsRoutes` |
| k | `auth.js` → name `auth-routes.js` (`auth.js` exists) | `auth` | `registerAuthRoutes` |
| l | `alerts.js` | `alerts` | `registerAlertRoutes` |
| m | `repository.js` | `repository` | `registerRepositoryRoutes` |
| n | `assignment-reports.js` | `assignment-reports` | `registerAssignmentReportRoutes` |
| o | `generated-documents.js` | `generated-documents` | `registerGeneratedDocumentRoutes` |
| p | `document-admin.js` | `document-reviews`, `document-reviewers`, `document-templates`, `research-document-templates`, `document-tags`, `document-categories`, `document-improvements`, `document-deletion-requests` | `registerDocumentAdminRoutes` |
| q | `research-imports.js` | `research-imports` | `registerResearchImportRoutes` |
| r | `knowledge.js` | `knowledge` | `registerKnowledgeRoutes` |
| s | `messages.js` | `messages` | `registerMessageRoutes` |
| t | `felix.js` | `/api/felix` `app.use` block (lines 173–~1300) | `registerFelixRoutes` |
| u | `documents.js` | `documents` | `registerDocumentRoutes` |
| v | `research.js` | `research` | `registerResearchRoutes` |
| w | `assignments.js` | `assignments` | `registerAssignmentRoutes` |

Any `/api/` prefix not in this table joins the row whose handlers surround it.

### Task 4.4: Move the existing top-level route files into `routes/`, and slim `app.js`

**Files:**
- Move (`git mv`): `budget-routes.js`, `work-plan-routes.js`, `reference-library-routes.js`, `research-instruments-routes.js`, `research-proposals-routes.js`, `research-requests-routes.js`, `staff-training-routes.js` → `backend/src/routes/` (names unchanged)
- Modify: their imports, `app.js` imports, `SOURCES` entries
- Test: `backend/test/app-composition.test.js`

- [ ] **Step 1: Write the failing test.**
  - `test('app.js is composition only')`: `readSource('api:app-entry')` (→ `['backend/src/app.js']`) has fewer than 400 lines.
  - It contains no `app.get(`, `app.post(`, `app.put(`, `app.patch(` or `app.delete(`.
- [ ] **Step 2: Run.** Expected: FAIL until the moves are done.
- [ ] **Step 3: Move the files**, then delete any remaining handler or helper still in `app.js` into its area module.
- [ ] **Step 4: Verify.** The test passes, the snapshot is unchanged, and `npm test`, smoke and `npm run check` pass.
- [ ] **Step 5: Commit.** `refactor(api): app.js holds composition only`.

## Stage 5 — Front end into `src/app`, `src/shared`, `src/modules`

### Task 5.1: Create `src/shared` and `src/app` for files that are already separate

**Files (all `git mv`; imports updated to `@/…`):**
- `src/api.ts` → `src/shared/api/api.ts`
- `src/components/*` → `src/shared/ui/*` (including `felix/`, `runtime/` and `workflow-next-action.css`)
- `src/hooks/*` → `src/shared/hooks/*`
- `src/utils/*`, `src/text-encoding-guard.ts`, `src/theme-preferences.ts` → `src/shared/lib/`
- `src/DateInputPolicy.tsx` → `src/shared/ui/DateInputPolicy.tsx`
- `src/AppErrorBoundary.tsx` → `src/app/AppErrorBoundary.tsx`
- `src/shared/ui/ThemeProvider.tsx` → `src/app/providers/ThemeProvider.tsx`
- `src/AIResearchChat.tsx`, `src/FelixAdmin.tsx`, `src/FelixAssistant.tsx` → `src/modules/felix/`
- `src/CalendarView.tsx` → `src/modules/calendar/`
- `src/DocumentReader.tsx` → `src/modules/documents/`
- `src/ExternalResearchImportModal.tsx`, `src/ExternalResearchReader.tsx` → `src/modules/research/`
- `src/InstitutionalReportsDashboard.tsx`, `src/ReportsModule.tsx` → `src/modules/reports/`
- `src/NoticeBoardWorkspace.tsx`, `src/NoticeComposer.tsx` → `src/modules/notices/`
- `src/NotificationCenter.tsx` → `src/modules/notifications/`
- Modify: `APP2_PROTECTED_MODULES.json` path `src/api.ts` → `src/shared/api/api.ts` (inside the v6 policy from Task 4.1)
- Modify: `SOURCES` entries for every moved file
- Test: `backend/test/frontend-layout.test.js`

- [ ] **Step 1: Write the failing test.** `test('only entry files and App.tsx sit directly in src (TS/TSX)')`: the `*.ts`/`*.tsx` files directly in `src/` ⊆ `['main.tsx', 'vite-env.d.ts', 'App.tsx']`.
- [ ] **Step 2: Run.** Expected: FAIL, listing the loose files.
- [ ] **Step 3: Move the files** with `git mv` and update the imports. Lazy `import("./X")` calls keep `lazy()` and only change their path.
- [ ] **Step 4: Verify.** The test passes; `npm run build` (includes `tsc -b`), `npm test` and smoke pass. Task 6.1's CSS comparison script, if already available, reports identical CSS.
- [ ] **Step 5: Commit.** `refactor(web): move shared code to src/shared and loose screens into modules`.

### Task 5.2: Core state and the shell into `src/app`

**Files:**
- Move: `src/App.tsx` → `src/app/App.tsx` (`git mv`); `src/main.tsx` imports `@/app/App`
- Create: `src/app/useAppCore.ts`. Move verbatim the session and user state, `active`/`setActive`, sidebar and menu state, `preferenceForm`, the notification toasts and helpers, and every handler that 3 or more areas use.
- Create: `src/app/shell/Sidebar.tsx`, `src/app/shell/TopBar.tsx`: the `<aside className="sidebar">` and top-bar JSX, verbatim, with props destructured under the same names.
- Create: `src/app/Icon.tsx` (the `Icon` component, lines 785–792 today)
- Modify: `SOURCES`: `web:app` → `['src/app/useAppCore.ts', 'src/app/shell/Sidebar.tsx', 'src/app/shell/TopBar.tsx', 'src/app/App.tsx']`. Re-point tests that match only the shell to `web:shell`.

**Interfaces:**
- Produces: `export function useAppCore(): AppCore`. `AppCore` is an exported type listing every value
  and setter that the hook returns, under the names they have today, e.g. `active`, `setActive`,
  `session`, `user`, `preferenceForm`, `setPreferenceForm`, `notify`. Area hooks in Task 5.3
  take `core: AppCore`.

- [ ] **Step 1: Run the full tests green before you start.**
- [ ] **Step 2: Move the code verbatim.** Inside `App`, write `const { active, setActive, … } = useAppCore();` so every following line is untouched.
- [ ] **Step 3: Verify.** `npm run build`, `npm test` and smoke pass. Manually click through Dashboard, sidebar collapse, the theme switch in Settings and sign-out in `npm run dev`.
- [ ] **Step 4: Commit.** `refactor(web): app shell and core state into src/app`.

### Task 5.3: One area out of `App()` (repeat per row, one PR each)

Recipe for area `<Area>` with `active` value(s) `<Pages>`:

**Files:**
- Create: `src/modules/<area>/use<Area>Area.ts`, which exports
  `use<Area>Area(core: AppCore, deps: <Area>Deps): <Area>Area`. It contains the area's
  `useState` hooks, effects, loaders and handlers, moved verbatim (re-indent only). `<Area>Deps`
  lists values it reads from other areas.
- Create: `src/modules/<area>/<Area>Page.tsx`, which exports
  `function <Area>Page(props: <Area>Area & Pick<AppCore, …>)`. The first line destructures the
  props under the same names; the rest is the JSX from the `active === "<Page>"` branch, verbatim.
- Modify: `src/app/App.tsx`:
  - `const { …names } = use<Area>Area(core, { … });` replaces the moved hooks;
  - `<Area>Page {...area} … />` replaces the JSX branch.
- Modify: `SOURCES`. Add `web:<area>` → `['src/modules/<area>/use<Area>Area.ts', 'src/modules/<area>/<Area>Page.tsx']`, and append both to `web:app` in the order the text appeared in `App.tsx`. Re-point tests to `web:<area>` where all their matches now fall inside the area.

- [ ] **Step 1: Run the tests green; note which tests read `web:app`, by running the guard listing.**
- [ ] **Step 2: Move the hook code, then the JSX, verbatim.** `tsc` decides the `<Area>Deps` and returned names: add exactly what fails to compile.
- [ ] **Step 3: Update the map and check each re-pointed test matches the same text**, as in Task 4.3 Step 3.
- [ ] **Step 4: Verify.** `npm run build`, `npm test` and smoke pass, and the built CSS is identical (Task 6.1 script). In `npm run dev`, open the area's pages and run its main action once.
- [ ] **Step 5: Commit.** `refactor(web): move <area> state and page out of App`.

Areas (order: least shared state first):

| # | Area folder | `active` pages |
|---|---|---|
| a | `audit` | Audit Logs |
| b | `settings` | Settings |
| c | `felix` | Felix Administration, AI Researcher |
| d | `calendar` | Calendar |
| e | `notices` | Notice Board |
| f | `users` | Team & Users, Leave |
| g | `messages` | Messages |
| h | `meetings` | Meetings |
| i | `reports` | Reports & Analytics |
| j | `notifications` | Notifications |
| k | `reviews` | Reviews & Approvals |
| l | `knowledge` | Knowledge Repository |
| m | `repository` | Document Repository, Documents (keep the redirect) |
| n | `research` | Research Repository |
| o | `tasks` | Tasks |
| p | `assignments` | Assignments |
| q | `dashboard` | Dashboard |

### Task 5.4: Shell size check

**Files:**
- Test: `backend/test/frontend-layout.test.js` (add a test)

- [ ] **Step 1: Add the test** `test('App.tsx is the shell only')`: `src/App.tsx` no longer exists; `src/app/App.tsx` has fewer than 600 lines; the TS/TSX files directly in `src/` equal `['main.tsx', 'vite-env.d.ts']`.
- [ ] **Step 2: Fix what fails.** Move leftover state into the area that owns it, or into `useAppCore`.
- [ ] **Step 3: Verify.** Build, tests and smoke all pass.
- [ ] **Step 4: Commit.** `refactor(web): App is shell only`.

## Stage 6 — CSS colocation

### Task 6.1: Built-CSS comparison script

**Files:**
- Create: `scripts/compare-built-css.mjs`
- Test: `backend/test/compare-built-css.test.js`

**Interfaces:**
- Produces: CLI `node scripts/compare-built-css.mjs <distA> <distB>`. It exits 0 when equal and
  1 with a diff summary otherwise. It also exports
  `compareCssDirs(a: string, b: string): { equal: boolean, report: string }`.
  - Files are paired by chunk name, i.e. the filename with `-[hash]` stripped.
  - Each pair is normalised: whitespace is collapsed, and comments and `sourceMappingURL` lines
    are dropped. The normalised texts must be equal.
  - An unpaired file means not equal.

- [ ] **Step 1: Write the failing test** using temporary dirs:
  - `test('equal when only hashes and whitespace differ')`;
  - `test('not equal when rule order differs')`;
  - `test('not equal when a lazy chunk CSS disappears')`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `build: add built-CSS comparison script`.

### Task 6.2: Single cascade entry `src/styles/index.css`

**Files:**
- Move: `src/app-styles.css` → `src/styles/index.css` (`git mv`; `@import` paths re-based). `src/main.tsx` imports `@/styles/index.css`.
- Modify: `src/app/App.tsx`. Its eager CSS imports (today's 10 `import "./….css"` lines that are not inside lazily loaded modules) move as `@import` lines to the end of `index.css`, in the same order.
- Modify: `SOURCES` (`css:app-styles` → `src/styles/index.css`)

- [ ] **Step 1: Build `main` into `dist-before/`.** Run `npm run build`, then copy `dist/assets` to a scratch folder.
- [ ] **Step 2: Make the move.**
- [ ] **Step 3: Verify.** `npm run build`, then `node scripts/compare-built-css.mjs <scratch>/assets dist/assets`. Expected: exit 0. If CSS from `App.tsx` imports was in a JS-chunk-specific CSS file, leave that import in place: equality decides.
- [ ] **Step 4: Run `npm test` and smoke.**
- [ ] **Step 5: Commit.** `refactor(css): single ordered cascade entry`.

### Task 6.3: Colocate loose stylesheets (one PR per destination group)

Recipe: `git mv` each file in the group, re-base its `@import` line in `src/styles/index.css` (the position stays the same), update `SOURCES`, build, compare against the pre-move build (exit 0), run `npm test` and smoke, and commit `refactor(css): colocate <group> styles`. The final group adds `test('no stylesheet directly in src')` to `frontend-layout.test.js`.

| Group | Destination | Files (from `src/`) |
|---|---|---|
| base | `src/styles/base/` | `styles.css`, `app-shell.css`, `actionable-navigation.css`, `app-button-clarity.css`, `app2-typography-hierarchy.css`, `app2-compact-layout.css`, `workspace-screen-navigation.css`, `app2-interactive-visuals.css`, `app2-button-system.css`, `app2-reader-contrast-fix.css`, `theme-readability-refinements.css` |
| legacy themes | `src/styles/themes/legacy/` | `app2-light-theme-polish.css`, `gold-grey-theme.css`, `low-contrast-navy-theme.css`, `app2-psc-slate-theme.css`, `app2-low-contrast-navy-theme.css`, `executive-gold-theme.css`, `sage-ivory-theme.css` |
| users | `src/modules/users/styles/` | `access.css`, `users.css`, `user-access-password-reset.css`, `temporary-password-visibility.css`, `user-directory-redesign.css` |
| research | `src/modules/research/styles/` | `research.css`, `research-phase5.css`, `research-*-v*.css` (all versioned research files), `research-work-progress.css`, `research-workflow-phase2.css`, `external-research-phase3.css`, `research-brief-visibility-fix.css`, `research-team-professional-contrast.css`, `research-discussion-composer-fix.css`, `research-dashboard-queue-scroll-v5.css`, `research-workspace-simplified-final.css` |
| documents | `src/modules/documents/styles/` | `documents.css`, `document-builders-phase6-8.css`, `document-reader.css`, `workspace-document-overview.css` |
| reports | `src/modules/reports/styles/` | `reports.css`, `reports-module.css`, `institutional-reports.css` |
| notices | `src/modules/notices/styles/` | `notice-board.css`, `notice-fix.css`, `notice-workspace.css` |
| notifications | `src/modules/notifications/styles/` | `notifications.css`, `notification-detail.css`, `notification-filters.css`, `inbox-ordering.css`, `operational-alerts.css` |
| felix | `src/modules/felix/styles/` | `ai-chat.css`, `felix.css`, `felix-actions.css`, `felix-admin.css` |
| calendar, audit, settings | `src/modules/{calendar,audit,settings}/styles/` | `calendar.css`; `audit.css`; `settings.css` |
| dashboard | `src/modules/dashboard/styles/` | `dashboard-phase2.css`, `manager-completed-work-v15-5-6.css`, `manager-completed-work-v15-5-6-1.css`, `manager-completed-work-layout-v15-5-6-7.css`, `assignment-notifications-dashboard-refinement-v1.css` |
| assignments | `src/modules/assignments/styles/` | `assignments-phase3.css`, `assignments-phase4.css`, `assignment-structure-plan.css`, `assignment-report-builder.css`, `assignment-overview-v4.css`, `assignment-tasks-assignment-modal.css`, `assignment-tasks-task-requests.css`, `assignment-task-workspace.css`, `assignment-report-simple-v3.css` |
| tasks | `src/modules/tasks/styles/` | `task-review-routing-v12.css`, `task-review-action-clarity.css`, `task-report-owner-access.css`, `task-section-workspace.css` |

A loose file not listed here goes to the group whose screen it styles. If in doubt, put it in `base`.

## Stage 7 — Semantic tokens and themes

### Task 7.1: Token layer, eight theme files and aliases

**Files:**
- Create: `src/styles/tokens/semantic.css`: `:root` with every token in the spec's §6.5 list and the Executive Gold values, plus the non-colour tokens moved from `src/styles/app2-executive-tokens.css`.
- Create: `src/styles/tokens/aliases.css`: today's variables (`--app2-*`, `--border-default`, `--accent`, `--psc-gold`, `--psc-black`, `--psc-green`, `--card-edge`, `--ws-hairline`, `--eg-*`, …) defined as `var(--<semantic>)`, so existing rules keep resolving.
- Create: `src/styles/themes/<slug>.css` × 8. Each holds only `html[data-theme="<slug>"] { --token: value; … }`, with values taken from that theme's current overrides (start from `src/styles/themes/legacy/*`).
- Modify: `src/styles/index.css`. Add the tokens, aliases and the eight themes **before** all other imports.
- Modify: `src/app/providers/ThemeProvider.tsx`, only if it does not already set `data-theme` to these eight slugs, with System resolved by `prefers-color-scheme`.
- Test: `backend/test/theme-tokens.test.js`

**Interfaces:**
- Produces: the token names in `semantic.css`. Every later task uses only these, adding new ones
  to `semantic.css` and all eight theme files in the same commit.

- [ ] **Step 1: Write the failing tests.**
  - `test('eight theme files, one per slug')`.
  - `test('theme files assign only custom properties under their own selector')`: each file's
    selectors equal `[html[data-theme="<slug>"]]`, and every declaration name starts with `--`.
  - `test('every semantic colour token is set by every theme')`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Tests pass; build passes. Compare screenshots of Dashboard in all eight themes before and after: there should be no visible change, because aliases resolve to the same values.
- [ ] **Step 5: Commit.** `feat(theme): semantic token layer and eight theme files`.

### Task 7.2: Ratchet and contrast guards

**Files:**
- Create: `backend/test/support/css-ratchet-baseline.json` (`{ "dataTheme": n, "hex": n, "rgb": n, "hsl": n, "named": n, "tsxHex": n }`, filled with today's counts)
- Create: `backend/test/css-colour-ratchet.test.js`
- Create: `backend/test/theme-contrast.test.js` (with a small parser and WCAG luminance function inside `backend/test/support/contrast.js`)

**Interfaces:**
- Produces: `contrastRatio(a: string, b: string): number` and `parseThemeTokens(cssText: string): Record<string,string>` in `support/contrast.js`. Colours accepted: `#rgb`, `#rrggbb`, `#rrggbbaa` (alpha composited over the pair's background), `rgb()`, `rgba()`. A token that resolves through `var()` is followed within the same theme, then `semantic.css`.

- [ ] **Step 1: Write the tests.**
  - The ratchet scans every `src/**/*.css` except `src/styles/tokens/` and
    `src/styles/themes/[a-z-]*.css`; `themes/legacy/` is counted. Each count must be ≤ its
    baseline. It also scans `src/**/*.tsx` for `#[0-9a-fA-F]{3,8}\b`.
  - Named colours: `\b(white|black|red|…css named colours)\b` in a value position. Exclude
    `transparent`, `currentColor` and `inherit`.
  - Contrast pairs, for each of the eight themes:
    - text ≥ 4.5: `--text-primary` and `--text-secondary` on each surface; `--on-accent` on
      `--accent`; `--control-fg` on `--control-bg`; `--control-active-fg` on
      `--control-active-bg`; `--tab-fg` on `--tab-bg`; `--tab-active-fg` on `--tab-active-bg`;
      each `--status-*-fg` on its `-bg`;
    - ≥ 3: `--border-strong` and `--focus-ring` colour on `--surface-panel`.
- [ ] **Step 2: Run.** The ratchet passes at the baseline. Contrast probably fails for some theme: fix the **token values** in that theme file (never the threshold) until it passes.
- [ ] **Step 3: Verify.** `npm test` passes.
- [ ] **Step 4: Commit.** `test(theme): colour ratchet and WCAG contrast guards`.

### Task 7.3: Report editor ribbon first (fixes the known bugs)

**Files:**
- Modify: `src/modules/report-builder/styles/report-builder.css`, `report-builder-command-layout.css`, `report-editor-standard.css`, `src/modules/research/styles/research-editor-ribbon-v14-8.css`, `src/modules/tasks/task-report-workspace.css`, `src/modules/tasks/styles/task-section-workspace.css`, `src/modules/report-editor/lexical-editor.css`, and the toolbar CSS of whichever editor live documents left in use for assignment reports.
- Modify: whichever of the 19 colour-pinning tests read these files and fail after the change (candidates: `report-builder-phase4e-image-polish`, `-phase5a-visual-foundation`, `-phase5b-ribbon-panel-polish`, `-presentation-foundation`, `-routing`, `-task-cleanup-v1-1`, `-task-visual-v1-2`, `-task-visual-v1-3`, `task-report-ribbon-template-layout`); rows in Task 7.4 list the rest
- Modify: `css-ratchet-baseline.json` (lower)
- Test: `backend/test/report-ribbon-tokens.test.js`

- [ ] **Step 1: Write the failing test.**
  - `test('ribbon active buttons use control-active tokens')`: the report-builder CSS sets the
    active and pressed button (`[aria-pressed="true"]`, `.is-active`, `.active` inside
    `.section-word-toolbar`) with `background: var(--control-active-bg)` and
    `color: var(--control-active-fg)`.
  - `test('ribbon tabs use tab tokens')`: the same for `[data-active-tab]` tab buttons and
    `--tab-*`.
  - `test('ribbon CSS has no raw colours or data-theme selectors')`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Replace the raw colours and delete the ribbon's `data-theme` overrides** in all listed files, including the ribbon rules in `src/styles/executive-gold-*.css`. Unscope Executive Gold layout rules for the ribbon. Update each colour-pinning test's assertion to the token, and list them in the commit message.
- [ ] **Step 4: Verify.**
  - Tests, contrast and build all pass.
  - Take screenshots of the assignment report editor and the task report editor with the
    **Left** and **Paragraph** buttons active and each ribbon tab selected, in all eight themes,
    and attach them to the PR. Black-on-black and washed-out tabs must be gone.
  - Lower the ratchet baseline to the new counts.
- [ ] **Step 5: Commit.** `fix(theme): report editor ribbon on semantic tokens`.

### Task 7.4: Area migrations (one PR per row)

Recipe for each row:
1. Write the failing test `backend/test/theme-area-<area>.test.js`. It asserts that the row's
   files contain no `data-theme`, no hex, no `rgb(a)`/`hsl` and no named colours, and that the
   row's section in `executive-gold-*.css` has been removed or moved.
2. Run it; it fails.
3. Make the changes:
   - Move each `html[data-theme="executive-gold"] …` rule for the area into the area's own CSS
     file with the theme scope removed (Executive Gold layout for every theme). Keep the same
     position in the cascade: put it in a file imported where the executive-gold file was, i.e.
     `src/styles/screens/<area>.css` imported at that point in `index.css`.
   - Replace the colours with tokens. Delete the other themes' overrides for the area.
   - Add a token only when two shades must stay distinct. Add it to `semantic.css` and all
     eight themes.
4. Update any colour-pinning tests in the row; lower the ratchet baseline.
5. Verify: tests, contrast, build and smoke all pass. Attach screenshots of the area's main
   screens in all eight themes to the PR, for review by eye.
6. Commit `refactor(theme): <area> on semantic tokens`.

| # | Area | Files (`data-theme` / hex / rgb counts today) | Colour-pinning tests to update |
|---|---|---|---|
| a | Shell: sidebar, frames, gloss, brand | `styles/executive-gold-sidebar.css` (24/15/18), `executive-gold-frames.css` (17/9/5), `executive-gold-gloss.css` (18/20/30), `executive-gold-psc-brand.css` (23/49/21), `styles/base/*` | `task-report-psc-branding` |
| b | Design system, kit, primitives | `executive-gold-design-system.css` (48/32/1), `executive-gold-workspace-kit.css` (55/17/10), `executive-gold-workspaces.css` (62/13/1), `app2-executive-components.css` (6/29/22), `app2-primitives.css`, `app2-executive-tokens.css` (folds into `semantic.css`) | — |
| c | Dialogs | `executive-gold-dialogs.css` (42/28/12) | — |
| d | Records and readers | `executive-gold-records.css` (83/59/38), `executive-gold-readers.css` (9/100/6), documents styles | `assignment-draft-reader-design`, `task-report-close-save-format-reader-v2` |
| e | Refined global pass | `executive-gold-refined.css` (113/24/24) | — |
| f | Research Workspace | `executive-gold-screens.css` § Research Workspace (lines ~56–225), `modules/research/**` (216 hex), `research-control-centre.css` (20/45/28) | `report-builder-phase5c-research-contrast-polish` |
| g | Reviews & Approvals | screens § Reviews & Approvals (~226–393), `modules/reviews/**` (103 hex) | — |
| h | Notifications | screens § Notifications (~394–759), notifications styles, `operational-alerts.css` (36/28/28) | — |
| i | Notice Board | screens § Shared page head and § Notice Board (~760–1050), notices styles | — |
| j | Calendar | screens § Calendar (~1051–1329), `calendar.css` | — |
| k | Meetings | screens § Meetings (~1330–1491), `modules/meetings/**` (565 hex), the 27 hex in `MeetingsWorkspace.tsx` | `meetings-minutes-authoring-attendance-repository-r1-4`, `meetings-v2-6-modular-command-centre-cleanup` |
| l | Document Repository | screens § Document Repository (~1492–1750), `modules/repository/**` (204 hex) | — |
| m | Reports & Analytics | screens § Reports & Analytics (~1751–1970), reports styles incl. `institutional-reports.css` (20/82/68), the 7 hex in `ManagementFilingReports.tsx` | — |
| n | Team & Users, Leave | screens § Team & Users and § Leave (~1971–2186, ~2445–2584), users styles | — |
| o | Audit Logs, Settings | screens § Audit Logs and § Settings (~2187–2444) | — |
| p | Messages and floating chat | screens § Messages and § Floating team chat (~2585–2759, ~2957–end), `modules/messages/**` (165 hex) | — |
| q | Sign-in and phone pass | screens § Sign-in and § Phone pass (~2760–2956) | — |
| r | Assignments | `modules/assignments/**` (359 hex), assignments styles | `report-draft-persistence-lock-v1` (only its colour assertions) |
| s | Tasks | `modules/tasks/**` (281 hex), tasks styles | `task-report-autosave-richcontent-contract`, `task-report-published-pdf-unicode`, `task-report-ribbon-template-layout`, `task-report-template-preservation` (any not finished in 7.3) |
| t | Dashboard | `modules/dashboard/**` (103 hex), dashboard styles incl. `assignment-notifications-dashboard-refinement-v1.css` (16/17/86) | — |
| u | Report builder remainder | `modules/report-builder/**` and `modules/report-editor/**` rules left after 7.3 | remaining `report-builder-*` colour tests |
| v | Felix | felix styles, `src/shared/ui/felix/FelixCharacter.tsx` (26 hex: move to CSS custom properties on the SVG root) | — |
| w | Budgets, workflow, misc | `modules/workflow/**`, `modules/users/**`, `shared/ui/*.css`, `src/DocumentReader` inline hex | — |
| x | Retire legacy | delete `src/styles/themes/legacy/*`, `src/styles/tokens/aliases.css` entries no longer referenced, and the empty `executive-gold-*.css` files | — |

Line ranges are from `executive-gold-screens.css` today (3,249 lines). Use the section
comments, not the numbers, if they have shifted.

### Task 7.5: Ratchet to zero

**Files:**
- Modify: `css-colour-ratchet.test.js` (the baseline file is replaced by hard zeros)

- [ ] **Step 1: Change the ratchet to assert zero** for every count except inside `src/styles/tokens/` and `src/styles/themes/`.
- [ ] **Step 2: Run.** It passes. If it does not, return the leftovers to their Task 7.4 row.
- [ ] **Step 3: Commit.** `test(theme): no raw colours or theme selectors outside tokens`.

## Stage 8 — Workspaces and `@psc-app2/shared`

### Task 8.1: Workspace and package

**Files:**
- Modify: root `package.json`: `"workspaces": ["backend", "packages/*"]`; scripts `"build:shared": "npm run build -w packages/shared"`; `"build"` becomes `npm run build:shared && tsc -b && vite build`.
- Create: `packages/shared/package.json`:
  - `"name": "@psc-app2/shared"`, `"type": "module"`;
  - `"exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } }`;
  - `"scripts": { "build": "tsc -p tsconfig.json" }`;
  - dependency `zod` with the same range as the backend.
- Create: `packages/shared/tsconfig.json` (ES2022, `declaration: true`, `outDir: dist`, `rootDir: src`)
- Create: `packages/shared/src/index.ts`, `packages/shared/src/preferences.ts`
- Delete: `backend/package-lock.json` (folded into the root lockfile by `npm install`)
- Modify: `.gitignore` (`packages/shared/dist/`)
- Test: `packages/shared/test/preferences.test.js` (run by `node --test` after build), and register it in the root CI step

**Interfaces:**
- Produces, from `@psc-app2/shared`:
  - `THEME_MODES = ['Dark','Light','System','Gold Grey','Navy Blue','PSC Slate','Low-Contrast Navy','Executive Gold','Sage Ivory'] as const`
  - `ACCENT_COLORS = ['Gold','Blue','Green'] as const`
  - `DEFAULT_THEME_MODE = 'Executive Gold'`, `DEFAULT_ACCENT_COLOR = 'Gold'`
  - `themeModeSchema = z.enum(THEME_MODES)`, `accentColorSchema = z.enum(ACCENT_COLORS)`
  - `userPreferenceSchema`: the exact object from `preferenceSchema` in today's settings routes, with the two enums replaced by the schemas above
  - types `ThemeMode`, `AccentColor`, `UserPreferences` (`z.infer`)

- [ ] **Step 1: Write the failing test.**
  - `test('THEME_MODES matches the nine modes in order')`.
  - `test('userPreferenceSchema accepts every theme mode')`: it parses a full valid object for
    each of the 9 modes.
  - `test('rejects unknown theme')`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the package; run `npm install` at the root** to produce the single lockfile.
- [ ] **Step 4: Verify.** The package tests pass. `npm run build` at the root passes, and `npm test -w backend` passes.
- [ ] **Step 5: Commit.** `build: npm workspaces with @psc-app2/shared`.

### Task 8.2: Use the shared definitions on both ends

**Files:**
- Modify: `src/shared/lib/theme-preferences.ts`. Import `ThemeMode`, `AccentColor`, `THEME_MODES`, `ACCENT_COLORS` and the defaults; drop the local copies; keep its exported names (`ThemeMode`, `AccentColor`, `DeviceThemePreferences`, `THEME_STORAGE_KEY`, `DEFAULT_DEVICE_THEME`, `readDeviceThemePreferences`, `writeDeviceThemePreferences`) by re-exporting them.
- Modify: `backend/src/routes/settings.js`. `preferenceSchema` becomes `userPreferenceSchema` from the package; the variable name stays `preferenceSchema` (`const preferenceSchema = userPreferenceSchema`) so source tests still match.
- Modify: `backend/package.json`. Add the dependency `"@psc-app2/shared": "*"`.
- Test: `backend/test/theme-list-consistency.test.js`

- [ ] **Step 1: Write the failing tests.**
  - `test('schema.sql theme CHECK equals THEME_MODES')`: parse
    `CHECK(theme_mode IN(…))` from `readSource('sql:schema')` and deep-equal it to
    `THEME_MODES`.
  - `test('latest migration touching theme_mode equals THEME_MODES')`: find the
    highest-sorted file in `backend/migrations` containing `theme_mode_check` and compare its
    list.
  - `test('preferences round-trip for every theme')`: for each of the 9 modes,
    `userPreferenceSchema.parse` then `JSON.stringify` then parse gives an equal object.
  - `test('frontend no longer declares its own theme list')`: `readSource('web:theme-preferences')`
    does not match `/new Set<ThemeMode>\(\[/`.
- [ ] **Step 2: Run.** The last test fails and the others pass. The SQL tests pin the current agreement.
- [ ] **Step 3: Switch both ends to the package.**
- [ ] **Step 4: Verify.** Build, `npm test` and smoke all pass. In `npm run dev`, change the theme in Settings, reload, and check it persisted.
- [ ] **Step 5: Commit.** `refactor: theme and preference schema from @psc-app2/shared`.

### Task 8.3: Docker, compose, CI, Dependabot and scripts

**Files:**
- Modify: `backend/Dockerfile`:
  1. Copy `package.json`, `package-lock.json`, `backend/package.json` and
     `packages/shared/package.json`.
  2. `npm ci -w backend -w packages/shared --include-workspace-root=false`.
  3. Copy `packages/shared`, then `npm run build -w packages/shared`.
  4. Copy `backend/src`, `backend/migrations` and `backend/public/psc-logo.png`.
  5. `npm prune --omit=dev`.
  6. `WORKDIR /app/backend`, `CMD ["node","src/server.js"]`.
- Modify: root `Dockerfile` (build stage):
  1. Copy the root manifests and `packages/shared/package.json`.
  2. `npm ci --include-workspace-root -w packages/shared`.
  3. Copy `packages/shared` and the web sources.
  4. `npm run build`.
- Modify: `docker-compose.yml` and `docker-compose.production.yml`: the API `build` becomes `{ context: ., dockerfile: backend/Dockerfile }`.
- Create or modify: `.dockerignore` at the root. Exclude `node_modules`, `**/node_modules`, `dist`, `backend/uploads`, `.claude`, `docs` and `e2e` from the API context.
- Modify: `.github/workflows/*.yml`. Backend steps run `npm ci` once at the root and drop `cache-dependency-path: backend/package-lock.json`. Backend audit becomes `npm audit -w backend`.
- Modify: `.github/dependabot.yml`. Remove the `/backend` entry, and add `groups` to keep `security(frontend)` and `security(backend)` prefixes where Dependabot allows.
- Modify: `Start_App2.bat`, `backend/setup-local.ps1` and `scripts/guard/*.ps1`, wherever they run `npm ci` or `npm install` inside `backend/`.
- Test: `backend/test/deployment-security-config.test.js` and `deployment-training-contract.test.js` (existing: update any compose `build: ./backend` expectations through `readSource`)

- [ ] **Step 1: Update the existing deployment tests** for the new compose shape. Expected: FAIL.
- [ ] **Step 2: Make the changes.**
- [ ] **Step 3: Verify** from a clean clone, in a scratch folder:
  - `docker compose build` and `docker compose -f docker-compose.production.yml build` succeed;
  - `docker compose up -d`, then `curl http://localhost:<api-port>/api/health` returns 200;
  - `docker run --rm <web-image> ls /usr/share/nginx/html` shows only web assets;
  - the build-stage log shows no backend packages installed for the web image.

  Then run `npm test` and CI.
- [ ] **Step 4: Commit.** `build: workspace-aware Docker images, CI and Dependabot`.

## Stage 9 — Optional: W3C Design Tokens source

Start only if the user confirms after Stage 7.

### Task 9.1: DTCG 2025.10 JSON with Style Dictionary

**Files:**
- Create: `tokens/semantic.tokens.json` and `tokens/themes/<slug>.tokens.json` × 8. Use DTCG 2025.10: `$type: "color"` with `$value` as the 2025.10 colour object (`colorSpace`, `components`, `alpha`), plus `dimension`, `fontFamily` and so on.
- Create: `style-dictionary.config.mjs` (outputs `src/styles/tokens/semantic.css` and `src/styles/themes/<slug>.css` with the same selectors as today)
- Modify: root `package.json`: dev dependency `style-dictionary` (latest major supporting DTCG 2025.10); script `"tokens": "style-dictionary build --config style-dictionary.config.mjs"`.
- Test: `backend/test/tokens-generated.test.js`

- [ ] **Step 1: Write the failing test.** `test('generated CSS is up to date')`: run the `tokens` build into a temp dir and compare it with the committed CSS files.
- [ ] **Step 2: Convert the current CSS values into JSON.** Generate the files. `git diff` of the CSS should show only formatting, and the contrast test passes.
- [ ] **Step 3: Verify.** Tests and build pass.
- [ ] **Step 4: Commit.** `build(theme): DTCG token source with Style Dictionary`.

---

## Stage dependencies

- Stage 0 comes first.
- After Stage 0: 1, 2 and 3 can run in parallel.
- Stage 4 needs 2. Stage 5 needs 2 and 3, and its Task 5.1 needs Task 4.1's manifest.
- Stage 6 needs 5.
- Stage 7 needs 6.
- Stage 8 needs Task 4.3 row j (`settings.js`) and Task 5.1.
- Stage 9 needs 7 and the user's go-ahead.
