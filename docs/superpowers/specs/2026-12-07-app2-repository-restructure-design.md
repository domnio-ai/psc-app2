# App2 repository restructure — design

**Date:** 7 December 2026
**Repository:** `domnio-ai/psc-app2`, planning base `design/app2-psc-uwazi-style-2026-12-01` (`6072a84`)
**Status:** draft for approval (builder check done; answers folded in)
**Related:** [APP2 Modernisation Plan, 1 Dec 2026](../../APP2_MODERNISATION_PLAN_2026-12-01.md),
[Live report documents design](2026-12-07-live-report-documents-design.md)

## 1. Why

App2 works, but two files hold most of it: `src/App.tsx` (16,586 lines, 93 imports; almost
all of it is one `App()` function, lines 794–16,586, with 297 `useState` hooks and about 200
inner handlers) and `backend/src/app.js` (9,142 lines, 270 route handlers). The look is
spread over 97 loose CSS files in `src/` plus about 40 in `src/styles` and `src/modules`, with
1,902 `data-theme` override selectors in 27 files. Every change risks breaking another screen,
reviews are hard, and contrast bugs leak between themes. Examples are the black-on-black active
**Left** and **Paragraph** buttons and the washed-out ribbon tabs in the assignment report editor.

The goal is a repository where each area of the product lives in one place, where every theme
is a single list of colour choices, and where data shared by both ends (such as the list of
themes) is defined once. Getting there must never break the running system or the test suite.

## 2. Hard constraint: wait for live documents

`feature/live-documents-plan-1` (worktree `.claude/worktrees/live-documents-plan-1`) is in
progress. It touches `backend/src/app.js`, `backend/src/live-documents/`, `backend/src/auth.js`,
`backend/src/scope.js`, `src/modules/live-document`, the report editors, both `package.json`
files and adds `e2e/` and `playwright.config.ts`.

**No restructuring stage may start until that branch has merged into the base branch.** Stage 0
of the plan checks this and stops if it is not true. Documents (this design and its plan) may
be committed now.

## 3. Goals, non-goals, anti-goals

**Goals**

1. `backend/src/app.js` becomes a short composition file: setup, middleware, the ordered list of
   route registrations and the error handlers (target under 400 lines). Route handlers live in
   `backend/src/routes/<area>.js`.
2. `src/App.tsx` becomes a thin shell. The shell, providers and page switch live in `src/app/`;
   each product area lives in `src/modules/<area>/`; shared pieces live in `src/shared/`.
3. No loose CSS files in `src/`. Each stylesheet lives beside the module that owns it, and one
   ordered entry file defines the cascade.
4. One semantic token layer. All nine existing theme modes stay. That is eight theme files,
   because "System" only picks Light or Dark at runtime. Each theme only remaps the tokens under
   `html[data-theme="…"]`. Component CSS uses tokens, never raw colours, and never
   `data-theme` selectors.
5. Every theme passes an automatic contrast check for the token pairs that matter. The known
   editor contrast bugs are fixed as the first proof.
6. An npm workspace with `packages/shared` (`@psc-app2/shared`) holding zod schemas and enums
   that both ends use, starting with the theme and accent lists.
7. The loose root documents move into `docs/`.
8. Every stage merges on its own, with `npm run build` and `npm test` (backend) green and the
   Playwright smoke suite (added by live documents) green. Stage 0 adds a GitHub Actions
   workflow that runs all three on pull requests into the base branch, so "green" means green in CI.

**Non-goals.** These belong to the Modernisation Plan or later work, not here:

- React Router, TanStack Query, Radix, or any UI library adoption.
- Reducing the number of themes. The user chose to keep all nine modes.
- Pixel-faithful colours. Small shade drift while colours collapse onto tokens is accepted (§6.5).
- Rewriting the text-matching tests as behaviour tests.
- Moving the web app into `apps/web` (see §6.5).
- Renaming CSS classes, changing API shapes, permissions or stored data.

**Anti-goals.** Any of these makes the work a failure even if the code "works":

- A visible change on any screen during a *move* stage (stages 1–6 and 8). Move stages are text-preserving.
- Deleting or weakening a test to get a stage through. A test may be retargeted. Its assertion
  only changes where a stage deliberately changes the thing it pins, and that change is listed
  in the stage.
- A single big-bang PR, or a stage that only works once a later stage lands.
- Losing the Express route registration order (middleware such as
  `app.use('/api/assignments/:id', …)` and the final 404 handler depend on it).

## 4. What the tests do today, and why it shapes everything

`backend/test/` holds 315 test files, run by `node --test backend/test/*.test.js` from the
repository root. About 220 of them read source files by path and regex-match the text: 120
read `src/App.tsx`, 101 read `backend/src/app.js`, and many read specific CSS files. Paths are
written in three styles (`'src/App.tsx'`, `'../src/app.js'`, `` `${root}/src/App.tsx` ``) and
through several local `read` helpers. 19 tests pin literal colour values and 3 pin
`data-theme` or `executive-gold` text. `report-draft-persistence-lock-v1.test.js` also reads
`APP2_PROTECTED_MODULES.json`.

The guard tooling in `scripts/guard/` reads `APP2_PROTECTED_MODULES.json` and
`APP2_FEATURE_CONTRACTS.md` from the repository root. `Verify-App2-Regression.ps1` runs
`node --check` on `backend/src/app.js`.

## 5. Approaches considered for the tests

| | Approach | Trade-off |
|---|---|---|
| A | Retarget each test's path in the same commit as each move | Strictest. Roughly 100 test edits for the backend split alone; noisy, error-prone diffs |
| **B** | **Source-map helper (chosen)** | One-off conversion; later moves edit one map file. A name that spans several files joins their text, so a regex could match across a file boundary |
| C | Replace text-matching tests with behaviour tests first | Best long-term; very large, and breaks "existing tests pass at every stage" |

**Chosen: B.** Stage 2 adds `backend/test/support/source-map.js`, which exports
`readSource(name)` and a `SOURCES` map from logical names to one or more repository paths:

```js
// backend/test/support/source-map.js (shape, not final code)
export const SOURCES = {
  'web:app':            ['src/App.tsx'],
  'api:app':            ['backend/src/app.js'],
  'css:report-builder': ['src/modules/report-builder/styles/report-builder.css'],
  // …
}
export function readSource(name) { /* resolve from repo root, join files with '\n' in map order */ }
```

Rules:

- Every test that reads product source goes through `readSource`. A guard test fails if any
  test file reads `src/` or `backend/src/` directly.
- Names start out mapping to today's single file, so conversion changes no behaviour.
- When code moves, the map entry changes to the new file(s). Regexes are not touched.
- **Keep names narrow.** When a file splits, tests are re-pointed to the narrowest name that
  still satisfies them (for example `api:assignments` rather than `api:all`). A name joins
  several files only where one test genuinely asserts across them. In that case the files are
  listed in registration (or import) order so ordering regexes still hold.
- A map test checks that every path in `SOURCES` exists and every name is used by some test.
- The helper resolves the repository root the same way the existing tests do (`process.cwd()`,
  stepping up from `backend/`), so `npm test` works from both the root and `backend/`.

## 6. The design

### 6.1 Documents

Move the loose root documents into `docs/`, grouped into `docs/operations/` (`ADMIN_GUIDE.md`,
`DEPLOYMENT.md`, `HOST_DEPLOYMENT.md`) and `docs/history/` (`PATCH_NOTES.md`). Existing
`docs/` files are grouped the same way: `docs/plans/` for dated plans and audits, and
`docs/felix/` for the `FELIX_*` series. `docs/superpowers/` and `docs/guard/` stay where they
are.

**Stay at the root:** `README.md`, `APP2_PROTECTED_MODULES.json` and `APP2_FEATURE_CONTRACTS.md`.
The last two are guard infrastructure that the guard scripts and a test read by root path.
Moving them would mean a guard upgrade, which is out of scope. Internal links between
documents are updated in the same commit. `README.md` gains a short "Where things live" section.

### 6.2 Path alias

Add an `@` alias for `src/`: `resolve.alias` in `vite.config.ts` and `compilerOptions.paths`
(`"@/*": ["src/*"]`) in `tsconfig.json`. New and moved front-end code imports through
`@/…` instead of long relative chains.

### 6.3 Back end: route modules

Target layout:

```
backend/src/
  app.js                  composition only: helmet/cors/body parsing, ordered register*Routes calls, 404, error handler
  server.js               unchanged entry point
  lib/                    helpers now defined inside app.js: validate, governedDate, fail, upload helpers…
  access/                 canAccessAssignment, canAccessResearch, loadGeneratedDocumentAccess…
  routes/
    auth.js  users.js  settings.js  dashboard.js  assignments.js  assignment-reports.js
    tasks.js  task-requests.js  documents.js  document-reviews.js  generated-documents.js
    repository.js  research.js  research-imports.js  knowledge.js  felix.js  messages.js
    notifications.js  alerts.js  calendar.js  analytics.js  audit-logs.js  …
  (existing sub-folders reports/, meetings/, messages/, notifications/, users/, live-documents/ stay)
```

- Each route module exports `register<Area>Routes(app, deps)`, the pattern already used by
  `budget-routes.js`, `reports/report-routes.js` and the eleven other registered modules. `deps`
  carries shared helpers so modules do not import `app.js`.
- Order of work: helpers and access checks move out first, then one area per commit, smallest
  first. Areas are taken from the `/api/<area>` prefixes (assignments 42 handlers, documents 39,
  research 38, messages 17, knowledge 15 and so on).
- Handler text moves **verbatim**. Formatting is not changed during a move, because the tests
  match source text.
- `app.js` calls the `register*` functions in exactly the order the handlers appear today.
  Path-scoped middleware (`app.use('/api/assignments/:id', …)`, `app.use('/api/research/:id', …)`)
  moves with its area and stays first inside that module.
- The existing top-level route files (`budget-routes.js`, `work-plan-routes.js`,
  `reference-library-routes.js`, …) move into `routes/` at the end. Their tests are re-pointed
  through the map.
- `backend/package.json` `check` changes to run `node --check` on every file in `src/`.
- **Guard upgrade, once, at the start of stage 4** *(designer's call)*: a single PR updates
  `APP2_PROTECTED_MODULES.json` (version 6) and `Verify-App2-Regression.ps1` to cover
  `backend/src/routes/`, `backend/src/lib/` and `backend/src/access/` as folders, and later
  `src/app/` and `src/shared/` for stage 5. Area PRs then need no further guard changes, so
  they can proceed without a per-PR guard sign-off. That PR also updates the test that reads
  the manifest.

### 6.4 Front end: shell, modules, shared

Target layout (keeps the existing `src/modules/` name, used by 15 areas and many tests):

```
src/
  main.tsx
  app/              App.tsx (shell), providers (ThemeProvider…), page switch, AppErrorBoundary
  modules/<area>/   pages and components for one area, plus its CSS (assignments, tasks, research,
                    repository, documents, reports, meetings, messages, notifications, users,
                    dashboard, reviews, budgets, workflow, felix, notices, calendar, settings, audit…)
  shared/
    api/            api.ts and typed clients
    ui/             today's src/components (App2Tabs, App2Tooltip, AppShell, WorkspaceHeader…)
    hooks/          useVisiblePolling…
    lib/            today's src/utils, text-encoding-guard, theme-preferences
  styles/
    index.css       the single ordered cascade entry (replaces app-styles.css)
    tokens/         semantic token definitions
    themes/         one file per theme: remaps tokens only
    base/           reset, typography, shell-wide rules
```

- Loose top-level components (`ReportsModule.tsx`, `CalendarView.tsx`, `FelixAdmin.tsx`, …) move
  into their modules.
- **`App.tsx` is one component, not many** *(correction after approval, 7 Dec)*. Its state and
  handlers share one closure and the page switch is `active === "<page>"` over 20 page names.
  For each area:
  - the area's `useState` hooks, effects and handlers move verbatim into a hook
    `src/modules/<area>/use<Area>Area.ts`, which takes the shared core (session, user,
    `active`/`setActive`, notify helpers) and returns everything the rest of `App` uses;
  - `App` destructures that return value under the same names, so the remaining code and the
    text-matching tests see the same identifiers;
  - the area's JSX branch moves verbatim into `src/modules/<area>/<Area>Page.tsx`, whose first
    line destructures the same names from its props.

  Cross-area dependencies are passed explicitly as hook parameters. An area whose state is read
  by many others (for example notifications or the session) moves into `src/app/` as core state
  first.
- This restructure does **not** introduce React Router. The page switch keeps working exactly as
  today; it just lives in `src/app/`.
- Done when `src/App.tsx` is gone (replaced by `src/app/App.tsx` under 600 lines) and nothing
  except `main.tsx` and `vite-env.d.ts` sits directly in `src/`.

### 6.5 CSS: colocate first, then tokens

**Colocation (move only).** Each loose `src/*.css` moves to its owning module or to
`src/styles/base/`. `src/styles/index.css` lists every eagerly loaded stylesheet with `@import`
in **exactly** today's cascade order. That order is the order produced by `app-styles.css`
(108 imports) followed by the CSS imports in `App.tsx` and its statically imported modules.
Versioned patch files (`*-v14-8.css`, `*-fix.css`) keep their names for now; merging them is
token-stage work.

*Lazy-loaded modules keep their own CSS imports* *(designer's call)*. `App.tsx` lazy-loads
ten components: CalendarView, MeetingsWorkspace, UserLeaveManagement, NotificationCenter,
StaffTrainingRegister, MessagesWorkspace, IncomingMessagePopup, FloatingChatWindow,
NoticeBoardWorkspace and AIResearchChat. Vite emits their CSS as separate on-demand files. Those
imports stay inside the module (only their paths change), so loading behaviour and the runtime
cascade are unchanged.

Verification for every colocation commit: a script in `scripts/` compares the `dist/assets/*.css`
of the previous commit's build with this one's. Files are paired by the chunk they belong to,
since hashes and names may differ. The normalised rule text of each pair must be identical, and
in the same order.

**Semantic tokens.** One set of semantic custom properties, defined once with the Executive Gold
values as the fallback on `:root`:

- surfaces: `--surface-canvas`, `--surface-panel`, `--surface-raised`, `--surface-sunken`, `--surface-overlay`
- text: `--text-primary`, `--text-secondary`, `--text-muted`, `--text-inverse`, `--text-link`
- borders and focus: `--border-subtle`, `--border-default`, `--border-strong`, `--focus-ring`
- accent: `--accent`, `--accent-hover`, `--on-accent`
- selection and pressed state: `--control-bg`, `--control-fg`, `--control-active-bg`,
  `--control-active-fg`, `--tab-bg`, `--tab-fg`, `--tab-active-bg`, `--tab-active-fg`
- status: `--status-{success,warning,danger,info}` with matching `-bg` and `-fg` pairs
- non-colour tokens (font, size, radius, shadow, spacing) carried over from
  `src/styles/app2-executive-tokens.css`

Existing `--app2-*` and `--border-default`-style variables become aliases of the semantic tokens
during the migration, so nothing breaks while areas move. The aliases are removed once unused.

**Themes.** There are eight theme files, `src/styles/themes/<slug>.css`: `executive-gold`,
`gold-grey`, `sage-ivory`, `light`, `dark`, `navy-blue`, `low-contrast-navy` and `psc-slate`.
The ninth mode, "System", resolves to Light or Dark at runtime. Each file contains only token assignments under
`html[data-theme="<slug>"]`. Values come from the colours each theme's overrides use today.

**One layout for all themes** *(user's decision, 7 Dec)*. Executive Gold's stylesheets carry
layout rules as well as colours (for example the notifications status strip becomes a
four-column grid), scoped to `html[data-theme="executive-gold"]`. Unscoping them gives every
theme today's Executive Gold layout, and themes then differ only in colour. Users of the other
seven themes will see layout changes on some screens. This is intended.

**Migration, one area at a time.** For each area, replace raw colours with tokens and delete the
area's `data-theme` overrides. When an override expresses a theme-specific need that tokens
cannot carry, add a token rather than keeping the selector. **The report editor ribbon goes
first**, because it carries the known bugs: the active Left/Paragraph buttons and the ribbon tabs
move to `--control-active-*` and `--tab-*`. Executive Gold has 1,627 of the 1,902 selectors, so
its values set the token defaults.

**Colour drift is accepted.** About 6,900 hand-picked values collapse onto a few dozen tokens per
theme, so near-identical shades will shift slightly on most screens. The user accepts this,
provided that:

- every theme passes the contrast check;
- each area PR carries before and after screenshots of that area in all eight themes;
- the screenshots are reviewed by eye, with no pixel-diff gate.

Add a token only when two shades are meant to differ (for example a selected row against a
hovered row), not to preserve every existing shade.

**Plan detail.** The user asked for every area migration to be spelled out in the plan as its
own task. Each task names the CSS files involved, their `data-theme` and raw-colour counts, the
tokens they need, the tests to update and the screenshot set.

**Ratchet guards.** These are added before the first migration, as node tests with no new
dependencies:

1. *No new raw colours or theme selectors.* A test scans CSS outside `src/styles/tokens/` and
   `src/styles/themes/` and counts hex, `rgb()`/`rgba()`/`hsl()` and named colours, plus
   `data-theme` selectors. Both counts must be at or below a committed baseline (today about
   5,400 hex, 1,500 `rgb(a)` and 1,902 `data-theme`). Each area commit lowers the baseline. The
   end state is zero. The 61 hex colours inside `.tsx` inline styles are counted and ratcheted
   the same way.
2. *Contrast.* A script reads all eight theme files and checks WCAG 2.2 contrast for the required
   pairs. Text on each surface must reach at least 4.5:1, and `--on-accent` on `--accent`,
   `--control-active-fg` on `--control-active-bg` and `--tab-active-fg` on `--tab-active-bg` must
   too. Borders and the focus ring must reach at least 3:1 against their surfaces. It fails on
   any theme below threshold. It runs as a backend test so CI picks it up.

The 19 tests that pin literal colour values are updated in the commit that tokenises their file.
Each one asserts the token instead (for example `color: var(--control-active-fg)`), and the
contrast test now covers the visual promise. Each such change is listed in the commit message.

**Optional final step: W3C Design Tokens.** Keep a `tokens/` source in the Design Tokens
Format Module 2025.10 JSON (`$value`, `$type`, one file per theme) and generate
`src/styles/tokens/*.css` and `src/styles/themes/*.css` with Style Dictionary. Generated files
are committed, and CI fails if regenerating changes them. This only pays off once the
hand-written token layer is stable. The plan marks it optional, to be decided after the token
migration.

### 6.6 Workspaces and `packages/shared`

**Layout.** The root `package.json` gains `"workspaces": ["backend", "packages/*"]`. The web app
stays at the root rather than moving to `apps/web`. Moving it would change every front-end
path, both Dockerfiles, CI and the map for no gain to this goal. `backend/` remains a
workspace in place.

**Package.** `packages/shared` is published locally as `@psc-app2/shared`. It is ESM, written in
TypeScript and built with `tsc` to `dist/` (JS plus `.d.ts`), so plain-JS Node and the Vite app
both consume the same output. Its only runtime dependency is `zod`. First contents:

- `THEME_MODES`, `ACCENT_COLORS`, `DEFAULT_THEME` and their zod enums
- `userPreferenceSchema` (today `preferenceSchema` in `app.js`)

`src/shared/lib/theme-preferences.ts` and `backend/src/routes/settings.js` import these
instead of their own copies.

**SQL cannot import JavaScript.** `schema.sql` and the migrations keep their CHECK lists. A test
asserts that the CHECK in `schema.sql` matches `THEME_MODES` exactly, so the four definitions
can no longer drift. A future theme change then needs a new migration, which the test enforces.
Old migrations are never edited.

**Knock-on changes** *(install details are the designer's call)*.

- npm workspaces use one root lockfile, so `backend/package-lock.json` is folded into the root
  `package-lock.json`.
- CI jobs install once from the root with `npm ci`.
- **API image:** `docker-compose.yml` and `docker-compose.production.yml` both build the API with
  context `.` and `dockerfile: backend/Dockerfile`. That Dockerfile copies the root manifests,
  `backend/` and `packages/shared`, then runs
  `npm ci -w backend -w packages/shared --include-workspace-root=false --omit=dev`, with a
  build step for `packages/shared`.
- **Web image:** the root `Dockerfile` copies `packages/shared`, then runs
  `npm ci --include-workspace-root -w packages/shared`, so backend dependencies stay out of the
  web build. It builds shared before `vite build`. The nginx stage is unchanged.
- Dependabot: the `/backend` npm entry is removed and the `/` entry now covers the whole
  workspace. Commit prefixes are kept by grouping.
- `Start_App2.bat`, `backend/setup-local.ps1` and `scripts/guard` are checked for `npm ci`
  in `backend/` and updated.

Each of these is its own commit inside the stage, with the build and Docker image verified.

**Later candidates** (listed, not in scope): status enums for assignments, tasks and reports;
the role list; date-policy constants.

## 7. Stage order

Each stage is one or more PRs. Each PR merges on its own with build, backend tests and
Playwright smoke green.

| Stage | Content | Depends on | Visible change |
|---|---|---|---|
| 0 | Gate: live documents merged; rebase; PR workflow (build, backend tests, smoke); record baseline | — | none |
| 1 | Documents into `docs/` | 0 | none |
| 2 | Source-map test helper and guard test | 0 | none |
| 3 | `@` alias | 0 | none |
| 4 | Back-end split: helpers, then one area per PR | 2 | none |
| 5 | Front-end split: `src/app`, `src/shared`, then one module per PR | 2, 3 | none |
| 6 | CSS colocation and `styles/index.css` (identical build CSS) | 2, 5 | none |
| 7 | Tokens and themes: ratchet and contrast guards, report editor ribbon first, then each area as its own PR | 6 | contrast fixes, accepted small shade drift, Executive Gold layout in every theme |
| 8 | Workspaces and `@psc-app2/shared` | 4 | none |
| 9 | Optional: DTCG 2025.10 JSON and Style Dictionary | 7 | none |

Stages 1, 2 and 3 can run in parallel after 0. Stage 4 can run in parallel with 5–7. Stage 8
needs only stage 4 (the preference schema must already sit in `routes/settings.js`).

## 8. Verification per stage

- `npm run build` at the root; `npm test` and `npm run check` in `backend/`.
- The Playwright smoke suite from live documents.
- Move stages: built CSS identical (stage 6); grep shows the moved text exists exactly once.
- Stage 7: contrast test green for all eight themes; before and after screenshots of each
  migrated area in all eight themes; ratchet baselines lowered.
- Stage 8: `docker compose build` and `docker compose -f docker-compose.production.yml build`
  succeed for both images, and the API starts and serves `/api/health`.

## 9. Left to the builder

- Exact area boundaries inside `App.tsx`, and which helper goes to `lib/` or `access/`. Follow
  the `/api/<area>` prefixes and the existing `src/modules` folders; when in doubt, keep a
  component with the module that renders it.
- Final semantic token names beyond the core list in §6.5, added as areas need them.
- Commit granularity inside a stage, as long as each PR stays independently green.
