# APP2 Modernisation Plan — 1 December 2026

**Repository:** `domnio-ai/psc-app2`
**Planning base:** `design/app2-modern-ui-2026-11-26-r2` (`33164fb`)
**Builds on:** [APP2 UI/UX Audit — 26 November 2026](APP2_UI_UX_AUDIT_2026-11-26.md) and draft PR #32

## Goal

Make APP2 look and behave like a current, professional institutional system, and add the
features users now expect, without breaking workflows, permissions, audit history or data.

The audit's completion rule applies throughout: a screen is not finished until its visual
design, interactions, responsive layouts, accessibility and connected workflow are verified
against the running application.

## Where we are starting from

| Area | Current state | Consequence |
|---|---|---|
| Stylesheets | 96 imported CSS files, ~32,900 lines, many layered fixes (`*-fix.css`, `*-v15-5-6-7.css`) | Every visual change risks breaking another screen |
| Themes | Nine theme modes; Executive Gold is the default | Nine times the visual testing; inconsistent look |
| Application shell | `src/App.tsx` is 16,271 lines, ~286 top-level components | Changes are hard to isolate, review and test |
| Routing | Page state held in `App.tsx`; no URL routing library | Weak back/forward, deep links and code splitting |
| Data loading | Hand-written fetch calls plus `useVisiblePolling` | Repeated loading/error code; polling instead of live updates |
| UI components | Hand-built; a few shared pieces in `src/components` | Inconsistent dialogs, menus, tables and accessibility |
| Frontend libraries | React, Lexical, pdf.js only | No icons, charts, tables, forms or toasts library |
| Branches | ~20 feature/fix branches from 25–26 Nov not yet in r2 | Restructuring now would cause large merge conflicts |
| Tests | Strong backend regression suite (1,394 tests in CI) | No browser-level UI tests or visual regression checks |

Positive foundations already exist: design tokens, a skip link, focus-visible styles,
breadcrumbs, role-based navigation, responsive breakpoints and a partial `src/modules/` split.

## Technology decisions

| Need | Choice | Why |
|---|---|---|
| Accessible UI primitives | **Radix UI** (dialog, dropdown, popover, tabs, tooltip, select) | Unstyled, so the PSC look is kept; keyboard and screen-reader behaviour built in |
| Styling | **Keep CSS + existing tokens**, organised with CSS `@layer` and one file per module | Lower churn than adopting Tailwind; fixes the cascade problem directly |
| Icons | **lucide-react** | One consistent, tree-shaken icon set |
| Routing | **React Router** | Real URLs, deep links, lazy-loaded pages |
| Server data | **TanStack Query** | Caching, retries, loading/error states, background refresh |
| Tables | **TanStack Table** | Sorting, filtering, pagination, column choice, bulk select |
| Forms | **React Hook Form + Zod** | Zod already validates on the backend; share the schemas |
| Charts | **Recharts** (ECharts if heavier dashboards are needed) | Reports & Analytics and institutional dashboards |
| Calendar | **FullCalendar** | Meetings, leave, public holidays, deadlines in one view |
| Drag and drop | **dnd-kit** | Kanban boards for assignments and tasks |
| Command palette | **cmdk** | Ctrl+K navigation, search and Felix entry point |
| Toasts | **Sonner** | Consistent success/error feedback |
| Live updates | **Server-Sent Events** from Express | Real-time notifications and notices; no new backend dependency |
| Browser tests | **Playwright** + **@axe-core/playwright** | Workflow, visual regression and accessibility checks |
| Frontend unit tests | **Vitest** + Testing Library | Component and hook tests |

Every new dependency must pass the existing Semgrep, Trivy, OSV and Gitleaks gates.

## Phases

### Phase 0 — Stabilise and integrate (must come first)

Restructuring `App.tsx` and the CSS before the open branches land would create conflicts across
most of them.

1. Decide which of the ~20 unmerged November branches are wanted; merge them into one
   integration branch in dependency order and run the full CI suite.
2. Finish and merge PR #32 (the first visual slice) after a live visual check.
3. Get APP2 running locally with seeded test data and a launch configuration for preview.
4. Capture baseline screenshots of every module at desktop (1440), tablet (768) and
   mobile (375) widths — the "before" record.
5. Add Playwright with smoke tests for login and the five most-used workflows
   (assignment create→complete, document upload→publish, task review, notice publish, leave request).
6. Freeze new one-off CSS patch files: from here, styles change only in their owning module file.

**Exit:** one integration branch with all wanted work, green CI, baseline screenshots, Playwright smoke suite in CI.

### Phase 1 — Design foundation

1. Confirm the design direction from the audit (ivory/white surfaces, restrained PSC gold,
   Inter, compact shell) and record it as a one-page style guide.
2. Reduce nine themes to **Light (default)** and **Dark**, plus a high-contrast option only if
   accessibility testing needs it. Remove the other theme files.
3. Consolidate tokens: one `tokens.css` for colour, spacing, radius, shadow, type scale and control sizes.
4. Build `src/components/ui/` on Radix + tokens: Button, IconButton, Input, Select, Checkbox,
   Dialog, Drawer, DropdownMenu, Tabs, Tooltip, Badge/StatusPill, Card, EmptyState, Skeleton, Toast.
5. Replace ad-hoc icons with lucide-react.
6. Build the CSS ownership map (which module owns each of the 96 files), then merge them into
   `@layer`-ordered files: `reset → tokens → base → components → modules → utilities`.
   Delete fix files once their rules are folded in and screenshots match.

**Exit:** shared component kit in use by the shell; stylesheet count under 25; no screen regressions against baseline.

### Phase 2 — Application architecture

1. Introduce React Router with one route per module, keeping every existing page name and the
   `Documents` → `Document Repository` redirect working.
2. Move each module's pages out of `App.tsx` into `src/modules/<module>/`, one module per PR,
   smallest first. Target: `App.tsx` holds only providers, shell and routes (< 500 lines).
3. Lazy-load each module route to cut the initial download.
4. Introduce TanStack Query module by module, replacing manual fetch/polling code.
5. Add an Express SSE endpoint (`/api/events`, JWT-checked, per-user filtered) and use it for
   notifications, notices and assignment updates; keep polling as a fallback.

**Exit:** URL for every screen; browser back/forward and deep links work; `App.tsx` < 500 lines; Playwright suite green after every extraction.

### Phase 3 — Module-by-module redesign

Each module goes through the same loop: redesign → build with the component kit → Playwright and
axe checks → screenshots at three widths → sign-off against the audit inventory.

| Order | Module | Main improvements |
|---|---|---|
| 1 | Shell, navigation and dashboard | Compact sidebar, top bar with search and notifications, "Needs my attention" as actionable cards, role-specific widgets |
| 2 | Assignments and tasks | TanStack Table list with saved filters and bulk actions; Kanban board view (dnd-kit); clear status timeline |
| 3 | Document and research repository | Resolve Documents/Repository naming; grid/list views; preview side panel; version history drawer |
| 4 | Calendar, meetings and leave | One FullCalendar view for meetings, deadlines, leave and public holidays; filters by person/team |
| 5 | Reports and analytics | Recharts dashboards, date-range picker, export to PDF/Excel from the same view |
| 6 | Notices and notifications | Live updates via SSE, read/acknowledge states, grouped inbox, filters |
| 7 | Felix / AI research | Chat panel with sources shown, Felix reachable from the command palette and from records |
| 8 | Users, settings, audit logs | Consistent admin tables, clear permission views, audit log filters |
| 9 | Login and account | Clean sign-in, password reset, session-timeout warning |

### Phase 4 — New modern features

Added once the relevant modules are on the new foundation:

- **Command palette (Ctrl+K):** jump to any page, search assignments/documents/people, run common actions, ask Felix.
- **Global search** across assignments, documents, research, notices and people (PostgreSQL full-text already exists).
- **Saved views:** users save table filters and column choices per module.
- **Bulk actions:** assign, change status, archive many records at once, with audit entries.
- **Real-time presence and updates:** see changes others make without refreshing.
- **Dark mode** and remembered user preferences.
- **Installable web app (PWA):** home-screen install on phones and offline read-only view of recent items.
- **Inline activity feed** on each record (comments, status changes, documents) in one timeline.

### Phase 5 — Quality gates (continuous, enforced in CI)

- Playwright workflow tests for every module, run on each PR.
- Visual regression screenshots at three widths; differences need approval.
- axe accessibility checks: no serious or critical WCAG 2.2 AA violations.
- Bundle-size budget per route; Lighthouse performance and accessibility scores tracked.
- Existing backend regression suite and security scans stay mandatory.

## Working rules

- Small PRs: one module or one foundation piece at a time, each independently revertable.
- No change to APIs, permissions, business rules or stored data inside a visual PR;
  backend changes (SSE, saved views, bulk actions) go in their own PRs with tests and audit logging.
- Every PR includes before/after screenshots.
- Use the separate test database for all local runs; never point development at production data.
- Update `docs/APP2_UI_UX_AUDIT_2026-11-26.md` status columns as screens are signed off.

## Risks

| Risk | Mitigation |
|---|---|
| Merge conflicts with unmerged branches | Phase 0 integrates them before any restructuring |
| Hidden visual regressions from CSS consolidation | Baseline screenshots + visual regression in CI; consolidate one module at a time |
| Breaking permissions while moving code | Backend remains the source of truth; Playwright tests per role |
| Users disoriented by change | Keep page names and navigation order; release module by module with short release notes |
| Dependency security issues | All new packages pass existing scanners; pin versions; Dependabot already active |

## First concrete steps

1. Agree which November branches go into the integration branch.
2. Run APP2 locally against a test database and capture baseline screenshots.
3. Add Playwright with the five smoke workflows.
4. Write the one-page style guide and choose Light/Dark as the supported themes.
