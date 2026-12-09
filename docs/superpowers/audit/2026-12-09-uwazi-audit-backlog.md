# PSC Uwazi audit backlog (from the user, 9 Dec 2026)

The user's own audit notes, gathered while Notifications was being finished.
Deal with these **after Notifications is done**, one screen at a time, with
the user confirming scope as for Notifications. The live documents work
replaces the Task Report editor, so check that branch before fixing (1).

## 1. Task Report editor (`/tasks/workspace`, report builder open)
User: "doesn't look right and well planned".
- Navy band instead of the PSC Uwazi green band; title "Output title" is bold.
- "You are completing Dominic Kibet's Task Report…" shown twice: in the band and again, cut off, in the row below.
- Ribbon tabs Insert / Layout / References / Review / View / Templates are almost invisible; if unavailable they don't say why.
- STATUS box text is cut off ("Add report content before submitting this Task Re…").
- Undo / redo icons render as "∩"; reviewer picker ("Ms. Step") uses a larger font than the rest.
- Return to Task, Minimize and × crowd the band (uniform style removed extra back / close buttons).
- Empty white box at the bottom right of the status bar.

## 2. Task workspace (`/tasks/workspace`, task overview)
- "← Tasks" back button in the band (uniform style: breadcrumb is the only way back).
- Work, Documents and Task Admin menu buttons on the dark band: white text on a light button, unreadable.
- "Responsible now" box: second line ("Work in Progress") barely readable.
- Documents dropdown ("Supporting documents"): titles, subtitle and Open / Preview links nearly invisible; only the orange meta line reads.
- "TASK OVERVIEW" eyebrow is clipped under the band.
- Status shown twice: "Work in Progress" in the band and again as a pill top-right.
- "Save Task Details" sticky footer button is cut off at the bottom.
- "Start Task Report" is a large glossy orange button unlike the other buttons.
- (Data, not style) Purpose reads "task test v2task test v2task test v2": check whether the form duplicates on save.

## Status (9 Dec 2026)
Both themes (Executive Gold, the user's account theme, and PSC Uwazi), user's choice.

**(2) Task workspace — done** (commit after this note):
- Back button replaced by a breadcrumb "Tasks / Task workspace".
- Work, Documents, Task Admin, Attach evidence and the Responsible box read as light text on the band in both themes; PSC Uwazi's task header is now a green band (it was white, which made the earlier band-text fix invisible).
- Supporting documents, Work and Task Admin dropdowns: dark text on white; Delete stays red.
- Status shown once (band subtitle): the stage line in the Responsible box and the Task Overview pill are gone.
- Save Task Details is pinned to the bottom of the screen.
- Start Task Report is an ordinary primary button.
- Also found: the Priority chip was dark text on a dark chip (and had an invalid colour); now soft tones in every theme.
- "TASK OVERVIEW" clipped under the band: that is the sticky band over scrolled content, not a bug; left as is.
- Purpose "task test v2task test v2task test v2": no code path found that repeats it; it looks like the text entered on the task. Not changed.

**(1) Task Report editor — done in PSC Uwazi** (the user chose PSC Uwazi as the target). Styles only, in `psc-uwazi-theme.css`, because the live documents branch rewrites `TaskSectionWorkspace.tsx`:
- Band shows the report's name; the "Output title" section label is hidden.
- "You are completing ..." shows once, in the row under the band.
- The x (same as Return to Task) is hidden.
- STATUS note wraps instead of being cut off; reviewer picker at 13px like its row.
- Undo / redo use a symbol font that draws the arrows.
- Already fine in PSC Uwazi: green band, readable ribbon tabs, Download button in the footer (the empty box was Executive Gold).
- Not done: Executive Gold versions of these, and giving Undo / Redo proper accessible names (needs a markup change in the file the live documents branch rewrites).
