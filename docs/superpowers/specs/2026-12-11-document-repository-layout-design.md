# Document Repository layout — design

**Date:** 11 December 2026 · **Status:** awaiting approval
**Related:** [Step workspaces design](2026-12-11-step-workspaces-design.md)

## Why

The user asked for the Document Repository to meet the same standard as the new step pages, and
for buttons across APP2 to be upgraded. Today (manager, 10 documents) the library starts about
1,100 px down the page, below seven separate bars. There are five overlapping ways to filter by
status or type, and 73 buttons, six on every row. It takes two screens to reach the list. Text
in the controls is 10–11 px.

## Goals

- The document list is visible without scrolling on a 1440×900 screen.
- One way to filter by status and one by type. Every other filter sits behind "More filters".
- Each row has one visible action (**Open**) plus a **⋯** menu.
- A green band with **← Back to Dashboard**, the title, one primary action
  (**Upload document**) and **Options**, like the step pages.
- The buttons follow the step-page standard: at least 36 px tall, 14 px text, filled primary,
  outlined secondary. Readable in all nine themes, with no blur.

## Non-goals

- Changing what any action does, who may do it, or any governance rule.
- Backend changes.
- Moving the Repository out of `App.tsx`.

## Anti-goals

- Losing any action a manager can reach today. Each one stays at most one menu away.

## Approaches

- **A. Recompose the existing screen** (picked by the user). Keep every component and handler,
  and change the arrangement and what shows by default. Lowest risk.
- **B. Rewrite as a new page module.** Cleaner, but a big change to a governed screen.
- **C. Restyle only.** Leaves the clutter, which is the real problem.

## Layout

```
[← Back to Dashboard]  DOCUMENT REPOSITORY                     [Upload document] [Options ▾]
NEEDS ATTENTION   (managers; only when a count is above 0)
  3 records need a reviewer [Show ›]    2 deletion requests [Review ›]    1 review [Review ›]
[ All 10 ][ Published 6 ][ Drafts & changes 3 ][ Awaiting review 0 ][ Archived 1 ][ Memos ]
[ Search title, number, owner…           ] [Type ▾] [Sort ▾] [More filters]        10 shown
Title                                    Type · owner · updated          Status  [Open] [⋯]
…
                                                          ← Previous  Page 1 of 1  Next →
```

- **Entry.** The sidebar opens the library directly. The counters landing page and its
  "Open full workspace" step go away for the Repository only.
- **Options menu.** Holds Bulk intake, Administration and assurance tools (the current
  administration hub and its four sub-panels), Governance queues, and Archive and deletion.
  Choosing one opens that existing panel below the band.
- **Tabs.** The five status counters become the tab row. Memos moves into its own tab instead of
  sitting above the library.
- **Type.** The record-family tabs and the "more records" chips (Tasks, Assignments, Research,
  Published/Final, Reports, Drafts) become one **Type** dropdown.
- **More filters.** Holds the source dropdown, "My documents", and the existing advanced search.
- **Draft tools.** The private-draft panels (counts, oversight, refinement) show only on the
  Drafts & changes tab.
- **Rows.**
  - The title stays a button that opens the existing record workspace.
  - Underneath it: type · owner · updated date. Draft and protection badges stay.
  - "Record no. pending · General Record · v1 · Working Document" and "Source: App2 Upload"
    show only when they carry information: a real record number, a version above 1, or a source
    other than an App2 upload.
  - **Open** is the existing Read action.
  - **⋯** holds Record workspace, Versions, Audit trail, Info and the existing More / governance
    actions.
- **Pagination.** One pager at the bottom, plus the top pager only when there is more than one
  page.

## My calls (correct any)

- **No side panel when a row is clicked.** The title keeps opening the existing record
  workspace. A new side panel would be new behaviour, which approach A avoids.
- **Researchers get the same layout without the Needs-attention strip.** Their Options menu
  shows only what they can use today.

## Tests

A new `e2e/repository.spec.ts`:

- The list's first row sits above 600 px on a 1440×900 screen.
- At most two visible buttons per row.
- Back returns to the Dashboard.
- Options opens the administration tools for a manager.
- The ⋯ menu reaches Versions and Audit trail.
- The Memos tab shows memos.
- The band and buttons have contrast of at least 4.5 in every theme.

Existing repository e2e and unit tests stay green.
