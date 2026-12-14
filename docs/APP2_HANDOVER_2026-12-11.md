# APP2 handover — 11 December 2026

For whoever continues this work, including on another account. This page holds no passwords,
tokens or database addresses: they stay in `backend/.env` on the machine.

## Where the work is

- **Branch:** `claude/magical-heisenberg-9f52ca`, pushed to `origin`.
- **Pull request:** https://github.com/domnio-ai/psc-app2/pull/35, into `main`. **Not merged.**
  The user merges; never merge it yourself.
- **Latest commit at handover:** `0d95c1f` (this document comes after it).
- **Local worktree on the original machine:**
  `C:\Users\Admin\psc-app2\.claude\worktrees\magical-heisenberg-9f52ca`. On another machine:
  `git fetch origin && git switch claude/magical-heisenberg-9f52ca`.
- `.claude/launch.json` is modified locally to run this branch's servers. **Never commit it.**

## Done on this branch (newest first)

| Commit | What the user gets |
|---|---|
| `0d95c1f` | The assignment lead edits the brief's text (new `PATCH /api/assignments/:id/brief`). A document's creator can change its protection: the Protection tab now has "Change protection". The chat "New message" pop-up shows only messages that arrive while the user is in the app; old unread messages no longer pop up after a sign-in. `performance.css` moved into `src/app-styles.css`. |
| `01ad7b8` | "Edit the brief" and "Edit the team" open separate short editors. The Team panel shows round coloured avatars, with the lead first. The duplicate "Add Knowledge" quick link is gone. |
| `fb947c8` | A chosen assignment lead now sticks. Saving used to demote the lead, blank the dates and block on hidden required fields. |
| `88553f7` | The app is fast again: blur and endless animations went from 6–8 to about 60 fps. Labelled Back buttons, Fix buttons that work, and a readable Options menu in all nine themes. |
| `fa1d019` and earlier | Step-page redesign for tasks, assignments and research; live-document previews and draft exports. |

## Waiting on the user

1. **Approve the Document Repository layout:**
   `docs/superpowers/specs/2026-12-11-document-repository-layout-design.md` (approach A:
   recompose the existing screen). Nothing is built yet.
2. **Team Chat redesign.** It was proposed in chat; the layout is below. The user asked for it
   ("redesign this") but has not approved this exact layout.

## Decided, not built: Reports & Analytics redesign

The user asked for analytics that "make sense" with graphics that please management, and chose
a **chart library** over restyling the hand-made charts.

- **Today:**
  - A counter landing page sits in front of "Open full workspace".
  - The Overview is about 3,000 px tall and repeats the same numbers 4–5 times.
  - Four gauges show a red "Needs attention" at 0% when there is simply no data.
  - Labels use jargon ("V28 Management Decision Brief").
  - There are 7 tabs, plus an "Advanced analysis" drawer of about 12 panels.
- **Code:**
  - Module: `src/modules/reports/ReportsModule.tsx`
  - Overview page: `src/modules/reports/pages/InstitutionalReportsDashboard.tsx`
  - Current hand-made charts: `src/modules/reports/components/ExecutiveVisuals.tsx`
  - Data: `GET /api/report-intelligence` (`api.reportIntelligence`). It already carries the
    KPIs, status counts, deadline risk, people workload and the record list.
- **Target Overview** (one screen, one click from the sidebar):
  ```
  [← Back to Dashboard]  REPORTS & ANALYTICS   [This quarter ▾]   [Export PDF] [Options ▾]
  On track 12 ▲2 | Overdue 3 ▼1 | Awaiting review 4 | Completed this quarter 9 ▲3   (each opens its list)
  Delivery over time (bars: new vs completed per month)  | Where work is now (donut by step)
  Deadlines coming up (overdue / this week / 2 weeks / later) | Team workload (per officer)
  Needs your decision: top 5 items, each with [Open]
  ```
  - A chart with too little data says "Not enough data yet" in grey, never a red 0%.
  - Tabs: Overview, Research, Team, Work plan & recommendations, Reports & exports.
  - The deeper analysis sits behind one "Deeper analysis" link.
- **Library:** Recharts (or similar), lazy-loaded with the reports screen only, so the rest of the
  app stays fast.
- **Chart rules** (the dataviz skill was followed; run its validator for any palette):
  - **Two-series categorical** (new vs completed): `#257de0`, `#f47230`. Passes; orange is below 3:1
    contrast, so show direct labels or a table view.
  - **Steps** (Brief→Close) are ordered, so use one blue ramp, light to dark. The first try
    (`#6aabf1,#338ced,#257de0,#1b64be,#1757ac,#0e3d7e`) **failed** the adjacent-lightness check.
    Choose steps further apart, e.g. from 250/350/450/550/650/700 of the blue ramp, and re-validate
    with `--ordinal`.
  - **Status colours** for overdue and due soon: critical `#dc3c3d`, warning `#fbb315`, good
    `#0aac23`. Always with a text label, never colour alone.
  - Hover tooltips on every chart; a legend for 2 or more series; one y-axis only.
- **Next steps:**
  1. Write the short design doc.
  2. Build behind the existing data.
  3. Add an e2e test: the Overview shows the four tiles and charts, and "Not enough data yet"
     appears when the data is empty.

## Proposed: Team Chat layout

- **Code:** `src/modules/messages/` holds `MessagesWorkspace.tsx`, `FloatingChatWindow.tsx`,
  `IncomingMessagePopup.tsx` and `messageRealtime.ts`.
- **Layout:**
  - **Band:** "← Back to Dashboard", the title and a "New chat" button.
  - **Remove** the three-counter strip, the extra Dashboard/Close buttons and the second orange "+".
  - **Left column:** search, filter chips All / Unread (n) / Groups, and the conversation list.
  - **Right column:** a header with name and presence, plus Search and Pop out. Messages get date
    separators, and an empty chat says "Say hello to …".
  - **Composer:** Enter sends, Shift+Enter starts a new line.
- **Fixes:**
  - The Felix button must not cover Send.
  - The pop-up sits above Felix and shows the date when a message is not from today.

## Reported by the user, not yet done

- **Report editor:**
  - The page has no margins: text touches the page edge.
  - The outline panel is cut off.
  - A stray "Report Body" label shows.
  - Document controls are missing; the user called it "not enjoyable to fill".
  - The user wants a **complete overhaul of reports**: brainstorm it with them before building.
- **Report reader findings, offered and not started:**
  - The paper area is too small.
  - There are two scrollbars.
  - The generic "Report body" banner.
  - Empty sections show blank paper.
  - The reviewer is named three times.
- **Button pass:** upgrade every button across APP2 to the step-page standard. Do it after the
  Repository redesign, and reuse its styles.
- **Templates:** the user said they "can't load new templates". No new templates exist since
  September, and the task picker shows only the 3 `task-*` templates. Ask the user what exactly
  fails.

## Known issues

- **Flaky test:** `e2e/live-editor.spec.ts`, A3 concurrent typing. It failed once in four runs: one
  character came out as a different letter. It touches whether typed text is kept, so investigate it.
- **Backend `npm test`:** 4 files (`report-review-comments`, `report-version-compare`,
  `reports-module`, `user-account-security-phase1`) fail with "DATABASE_URL is required" unless
  `DATABASE_URL` is set in the environment. This is environmental, not caused by this branch.
- **No way to remove a member:** no server route exists for it. The team editor shows current
  members as "On the team" rather than offering a tick box that would not work.

## Sample data in the local database

- **20 sample assignments**, titles starting with `[Sample]`, cover every step (Brief → Closed).
  They are in the local development database named in `backend/.env`; nothing is in production.
- **Their final reports** are records without written text, so opening one may show an empty editor.
- **To remove them:** delete the assignments whose title starts with `[Sample]`, together with their
  members, tasks and generated documents. Check before deleting.

## How to run and test

- **Servers:** `.claude/launch.json` (local, uncommitted) defines `branch-api` (port 8000),
  `branch-collab` (8010) and `app2-frontend` (5173).
- **Type check:** `npx tsc --noEmit -p .`
- **Step rules:** `npm run test:steps`
- **Browser tests:** `npx playwright test` takes about 11 minutes. Run **only one at a time**: they
  use ports 8100, 8110 and 5273.
  - They need `TEST_DATABASE_ADMIN_URL`: the `DATABASE_URL` from `backend/.env` with its database
    name changed to `postgres`. Derive it in the same command; never write it to a file:
    ```bash
    url=$(grep '^DATABASE_URL=' backend/.env | cut -d= -f2- | tr -d '\r"')
    export TEST_DATABASE_ADMIN_URL=$(node -e "const u=new URL(process.argv[1]);u.pathname='/postgres';console.log(u.toString())" "$url")
    npx playwright test
    ```
- **Backend:**
  - Run `npm test` inside `backend/`. Live-database tests need the same variable.
  - Some source-check tests read paths relative to the repository root; run them from there.

## Conventions

- **Commit messages** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **PR descriptions** end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- **Line endings:** `src/App.tsx` and several other files are stored with CRLF. Edit them by turning
  CRLF into LF, editing, then restoring CRLF.
- **Themes:** many theme CSS files use `!important` with high specificity. New rules use guarded
  selectors such as `:root .x:not(#a):not(#b)` with `!important`.
- **Layering:** full-screen workspaces sit at z-index 1100; `.modal-backdrop` is 1200, so editors
  open on top.
- **Before building any redesign:** show the user a layout and get approval. They answer quickly
  and send screenshots of what bothers them.
