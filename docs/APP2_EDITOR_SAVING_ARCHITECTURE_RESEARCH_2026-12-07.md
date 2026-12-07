# APP2 editor saving, architecture and public feedback: research, 7 December 2026

**Branch studied:** `design/app2-psc-uwazi-style-2026-12-01` (`779b855`)
**Question:** why report editors keep losing or failing to save work despite repeated fixes, what a permanent
fix looks like (editor, database, repository layout), and how a public feedback feature could work.

## 1. Short answer

The editor library (Lexical) is not the main cause. Work is lost because **every report area saves
in its own way, through layers that each change the text**, with no shared safety net:

- four separate save paths, each with its own rules, size limits and bugs;
- the stored format is HTML that is re-parsed and re-generated on every keystroke, by three different
  sanitisers (editor, server, reader), so text and formatting can change between "typed" and "stored";
- three of the four save paths have no protection against two sessions overwriting each other;
- nothing is kept in the browser if a save fails or the page closes mid-save;
- some saves also write a repository copy before answering, so a repository problem can make the
  save itself fail or stall.

Swapping the editor alone would not fix this. Changing **how documents are stored and saved** would
(one document model, one save service, versioned writes, a local safety copy). An editor change fits on
top of that, and becomes cheap once the save path is shared.

## 2. How saving works today

| Area | Editor screen | Save endpoint | Stored in | Body limit | Overwrite check |
|---|---|---|---|---|---|
| Task report (whole) | `TaskSectionWorkspace` | `PATCH /api/assignments/:id/tasks/:taskId/contribution` | `assignment_tasks` columns | 32 MB | **Yes** (409 "changed in another session") |
| Task report (one section) | `TaskSectionWorkspace` | `PATCH …/contribution-section` | `assignment_tasks` columns | **1 MB** (schema allows 5 M chars) | No |
| Assignment report | `TaskSectionWorkspace` | `PATCH /api/generated-documents/:id/sections/:sectionId` | `generated_document_sections.content` | 32 MB | **No**: last write wins |
| Research report | `ResearchReportWorkspace` | `PATCH /api/research/:id/report/:sectionId` | `research_report_sections.content` | 32 MB | **No**: last write wins |
| Meeting minutes | `MeetingsWorkspace` | `PATCH /api/meetings/:id/minutes` | `meeting_minutes.content` | **1 MB**, and content capped at **250,000 chars** | Row lock only, no version check |

On top of the table:

- **Repository copies are coupled to saves.** Every assignment-report section save, including the
  1.5-second autosave, queues *and runs* a repository sync before replying
  (`runAndReadRepositorySync`). Meeting minutes write the repository draft **inside** the save
  transaction, so a repository error rolls the minutes save back.
- **Version history is spread out.** It lives in `knowledge_versions` (547 rows, with a global unique hash
  that already caused HTTP 500s; see `eb9372b`), `task_report_versions`, `research_report_versions`,
  `generated_document_versions` and `meeting_minutes.version_no`.
- **Autosave lives in the screens.** Each workspace has its own timers, in-flight flags and "save on
  unmount" logic (`TaskSectionWorkspace.tsx` lines 280–600). The unmount save is an ordinary `fetch`
  without `keepalive`, so the browser may cancel it when the tab closes or navigates away.
  No screen keeps a local copy (IndexedDB) if a save fails.

### Data measured in the design database (read-only, counts only)

| Table | Rows | Rows with embedded base64 images | Largest | Average |
|---|---|---|---|---|
| `generated_document_sections` | 441 | 3 | 566,080 chars | 6,764 |
| `research_report_sections` | 150 | 2 | 566,080 chars | 13,375 |
| `assignment_tasks.blank_content` | 23 | 1 | 253,845 chars | 31,640 |
| `meeting_minutes` | 4 | 0 | 1,850 chars | 1,015 |

Pictures are stored inside the text as base64. **One pasted photo** takes a section past the 250,000-char
minutes cap and close to the 1 MB section-save limit. When that happens the save is refused, and the user
sees a generic error or nothing at all.

## 3. Why the fixes so far have not held

Recent commits fixed real symptoms one at a time: `fbf082a` (text lost on close), `eb9372b` (duplicate
hash 500s, minutes discarded on navigation) and `9759b5c` (21 editor defects). Each fix was made in one
area's code, and the other areas kept their own versions of the same problem. The underlying causes are
shared:

1. **HTML is the stored format.** The editor turns HTML into Lexical nodes and back on every change. Anything
   Lexical cannot represent is silently dropped on the next save. That includes nested tables (blocked
   outright), unusual spans and styles, and content pasted or imported from Word. The server then
   sanitises the HTML again with different rules (`sanitizeTaskReportHtml`), and the reader sanitises a third
   time.
2. **The editor can be replaced from outside.** When the `value` prop changes and the editor is not focused,
   for example after a toolbar click, the document is rebuilt from that value
   (`App2LexicalReportEditor.tsx` lines 984–994). Only the last 12 emitted versions are recognised as
   "our own echo". A server reply that differs, such as after server-side sanitising, can replace newer typed text.
   This is a risk found in the code, not yet reproduced live.
3. **Overwrites are silent.** Two tabs, or a manager and the author, editing the same assignment or research
   section simply overwrite each other.
4. **Size limits differ per route** and do not match the schemas.
5. **Saving does too much.** Repository syncing, version hashing and notifications run in the save
   request, so a save can fail for reasons that have nothing to do with the text.

## 4. Options

### Option A: keep Lexical and fix the save architecture (smallest change)
One document model, one save API with revision checks, local backup, and images as files (section 5).
Lexical stays. **This alone stops the loss.** The remaining weakness is Lexical itself: it is still
pre-1.0 (0.52), does not support nested tables, has a younger ecosystem for tables and Word import,
and has no official collaboration server.

### Option B: move to Tiptap 3 (ProseMirror), with the same save architecture (recommended)
- MIT-licensed core, built on ProseMirror, the most proven document engine in this space. It has a strict
  schema, mature tables, and JSON as its native format.
- **Store ProseMirror JSON, not HTML.** HTML is generated only for reading, export and repository copies,
  so nothing is lost in a round trip.
- Optional later: real-time co-editing with **Yjs + Hocuspocus** (MIT, self-hosted, Node). The server
  stores every change continuously through its Database extension (binary `bytea` column in Postgres), and
  **`y-indexeddb`** keeps a browser copy, so work survives a dropped connection or a closed tab. With this in
  place, a "Save" button is no longer needed.
- The existing `App2LexicalReportEditorHandle` interface (getHTML, executeCommand, find/replace, images)
  already separates the screens from the engine, so Tiptap can sit behind the same handle.
- Cost: paid Tiptap Pro add-ons (comments, track changes) are separate. We already have our own comments
  (`report_comments`), so they are not required.

### Option C: CKEditor 5 (most built-in features, licensing to check)
It has the strongest built-in collaboration, track changes, comments and Word/PDF export, all suited to a
review workflow. Those features are commercial, with custom pricing, and the open-source core is GPL. Choose
this only if PSC wants track changes and is willing to pay.

### Option D: BlockNote
It is Notion-style and block-based, built on Tiptap. It does not suit formal government reports (Word-like
layout, tables, numbered headings), so it is not recommended.

**Recommendation: B, in phases, with the Option A work done first.** Phase 1 below gives the
permanent safety net whatever editor we end up with, and is where most of the benefit comes from.

## 5. Target design

### Database
Replace the five content stores with one model shared by task, assignment and research reports and minutes:

```
documents            id, kind (task_report | assignment_report | research_report | minutes),
                     owner_entity_type, owner_entity_id, title, status, current_revision,
                     schema_version, created_by, updated_at
document_sections    id, document_id, position, title, owner_id, reviewer_id, status,
                     content_json (jsonb), content_text (for search), revision, updated_by, updated_at
document_revisions   id, document_id, section_id, revision, content_json, author_id, created_at,
                     reason (autosave | manual | submit | approve | restore)   -- append-only
document_assets      id, document_id, storage_key, mime_type, bytes, sha256, width, height
document_yjs_state   document_id, state bytea, updated_at       -- only if co-editing is adopted
```

- **Revision checks on every write:** the client sends `baseRevision`, and the server answers `409` with
  the newer content if someone else saved first. The UI then shows both versions side by side instead
  of silently overwriting.
- **Images are uploaded as files** to `document_assets` and referenced by id, never inlined as base64.
- **Repository copies, PDF and DOCX are produced by a background job** that reads a revision. They never
  run inside the save request.
- Existing rows migrate with a one-off script: HTML → editor JSON, base64 images → asset files.
  The old tables are kept read-only until the migration is verified.

### Save flow (one shared hook, `useDocumentSave`)
1. Every change is written to **IndexedDB** at once (local safety copy, with timestamp and base revision).
2. After a short debounce, the client sends `PATCH /api/documents/:id/sections/:sid` with `{content_json, baseRevision}`.
3. On success the local copy is cleared and the status shows "Saved hh:mm". On failure the local copy stays,
   the client retries with backoff, and the status shows "Not saved: retrying".
4. On `pagehide` it sends the pending change with `fetch(…, {keepalive: true})`.
5. On opening, if a local copy is newer than the server revision, the user is asked to restore it.

This flow does not depend on the editor and replaces the per-screen timers.

## 6. Repository and code layout

What exists now: `src/App.tsx` is 16,271 lines; `backend/src/app.js` is 8,616 lines of largely
one-line route handlers; there are 117 files at the `src` root and 188 CSS files; migrations use two
naming schemes with duplicate numbers (`039_…` twice, `043_…` twice); there are 49 branches.

Proposed layout (npm workspaces, one repository):

```
apps/web          React app, routed (React Router), one folder per module
apps/api          Express API, one router file per module, no route logic in app.js
apps/public       small public feedback site (section 7)
packages/editor   editor engine, toolbar, useDocumentSave, schema, HTML/DOCX export
packages/shared   zod schemas and TypeScript types shared by web and api
db/migrations     single timestamped naming scheme, one runner, applied-migrations table
```

Move one module at a time, starting with **documents/editor**, since that is the code being rewritten
anyway, and clear old branches before restructuring, as the modernisation plan already says.

## 7. Public feedback feature

### What it is
Members of the public send feedback, complaints, suggestions or comments on published reports, receive a
reference number, and can check status. Staff triage, assign, respond and report on it.

### Design principles
- **Keep the public side separate from the internal system.** Use a small public site (`apps/public`)
  or a strictly limited public API prefix. It can **only create a submission and check its status by reference
  and secret code**. It cannot log in, search or read any internal data. The internal APP2 stays off the public internet.
- **Abuse protection:** rate limiting (the `auth_rate_limit_buckets` table already exists), a bot check
  (for example Cloudflare Turnstile), a size limit, scanning or blocking of attachments, and a honeypot field.
- **Data protection (Kenya Data Protection Act 2019 and its 2021 Regulations):** a privacy notice and
  consent on the form; anonymous submission allowed; collect only what is needed; a retention period;
  personal data encrypted at rest; access limited to the feedback team; a data protection impact
  assessment before launch.

### Data model
```
public_feedback          id, reference (e.g. PSC-FB-2026-000123), status_code_hash, category,
                         subject, message, related_report_id (nullable), channel (web|email|sms),
                         is_anonymous, submitter_name_enc, submitter_contact_enc, consent_at,
                         status (Received | In Review | Assigned | Responded | Closed),
                         assigned_to, due_at, created_at
public_feedback_events   feedback_id, actor_id, action, note, visible_to_public, created_at
public_feedback_files    feedback_id, storage_key, mime_type, bytes, scan_status
```

### Internal workflow
A triage queue in APP2 handles categorise → assign → respond, with due dates and reminders (reusing the
notification and reminder services). A reply can be marked public, so the submitter sees it when checking
their reference. Feedback can be linked to a research request (`research_requests`) or a report
recommendation (`report_recommendations`). A dashboard shows volumes, response times and themes.

### Later channels
Email intake to a feedback mailbox; SMS or USSD for people without internet access (through an SMS
gateway); an optional published "you said, we did" summary.

### Questions for PSC before building
1. What can the public comment on: published reports only, or PSC services generally?
2. Are anonymous submissions allowed?
3. Will responses or summaries be published?
4. Who triages, and what response time is promised?
5. Where will the public site be hosted, and under which domain?

## 8. Suggested order of work

| Phase | Work | Result |
|---|---|---|
| 1 | Shared `documents` model and API with revision checks; `useDocumentSave` with IndexedDB backup and keepalive; images as files; repository sync moved to a background job; one body limit | Work stops being lost, whatever the editor |
| 2 | Migrate task, assignment and research reports and minutes into the new model; retire the old save routes | One save path to maintain |
| 3 | Tiptap 3 behind the existing editor handle; JSON storage; server-side HTML/DOCX/PDF from JSON | No round-trip losses; nested tables and Word import improve |
| 4 | Public feedback: public site, intake API, triage queue | New feature, isolated from internal data |
| 5 (optional) | Yjs + Hocuspocus real-time co-editing | Several people can edit one report at once |
| Throughout | Repository restructure module by module, starting with the editor package | Smaller, testable pieces |

Each phase needs browser-level tests that type, close tabs, cut the network and edit from two sessions
at once, then check the database, because the current test suite only covers the API.

## Sources
- Editor comparisons (vendor-written, treat as opinion): [Liveblocks: which rich text editor framework](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025),
  [Velt: best rich text editors for React](https://velt.dev/blog/best-rich-text-editors-react-comparison),
  [CKEditor vs Tiptap](https://ckeditor.com/ckeditor-vs-tiptap)
- Hocuspocus persistence: [Persistence guide](https://tiptap.dev/docs/hocuspocus/guides/persistence),
  [Database extension](https://tiptap.dev/docs/hocuspocus/server/extensions/database.md),
  [Hocuspocus 4 stable release](https://tiptap.dev/blog/release-notes/hocuspocus-4-stable-release)
- Kenya data protection: [Data Protection Act 2019](https://new.kenyalaw.org/akn/ke/act/2019/24),
  [Complaints Handling and Enforcement Regulations 2021](https://new.kenyalaw.org/akn/ke/act/ln/2021/264/eng@2022-12-31),
  [ODPC Data Protection Handbook](https://www.odpc.go.ke/wp-content/uploads/2024/02/PERSONAL-DATA-PROTECTION-HANDBOOK.pdf)
