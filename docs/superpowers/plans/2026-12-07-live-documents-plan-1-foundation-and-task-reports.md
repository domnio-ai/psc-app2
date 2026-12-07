# Live Report Documents, Plan 1: Foundation and Task Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the task report editor with a live collaborative document (Tiptap + Yjs + Hocuspocus)
that saves continuously, stores explicit sections, changes template safely, and passes the browser
acceptance tests. This builds the shared foundation that plans 2–5 reuse.

**Architecture:** A new Hocuspocus sync process (`backend/src/collab-server.js`) holds live Yjs documents,
authenticates with the existing JWT and access rules, and stores state to new `documents*` tables in
PostgreSQL. The React app replaces `App2LexicalReportEditor` with a Tiptap editor (only in task reports
for this plan), connected through `/collab/` and backed by IndexedDB. REST endpoints handle everything that
is not typing: creating a document, templates, snapshots, assets and submission. On submit, the existing task
review workflow receives the rendered HTML, so reviewer views, PDF and repository records keep working unchanged.

**Tech Stack:** Tiptap 3.35 (`@tiptap/core`, `react`, `starter-kit`, `extension-collaboration`,
`extension-collaboration-caret`, `extension-unique-id`, `extension-table`, `html`), Hocuspocus 4.9
(`server`, `provider`, `extension-database`, `transformer`), Yjs 13.6, y-indexeddb 9.0, happy-dom 21
(server-side DOM), Playwright 1.65, node:test, PostgreSQL 17, Express 5.

**Spec:** [docs/superpowers/specs/2026-12-07-live-report-documents-design.md](../specs/2026-12-07-live-report-documents-design.md)

**Later plans (not in this one):** 2 assignment reports, 3 research reports, 4 meeting minutes,
5 full content migration plus removal of Lexical and the old save routes and columns.
**Deferred on purpose:** wiring review comments to the `commentAnchor` mark (spec §7.7). The mark is defined here,
and the comments panel moves to it in plan 2, where comments are most used. Until then, task-report comments keep
working on the submitted HTML, as today. Handing over report ownership for a task report is done by reassigning
the task (the existing control), which the trigger follows.

## Global Constraints

- Free licences only (all listed packages are MIT, except Playwright, which is Apache-2.0). No Tiptap Pro, no Tiptap Cloud; all data stays on PSC servers.
- Store debounce: **2000 ms**, maximum wait **10000 ms**; also store on last disconnect.
- Periodic snapshot after **30 minutes** of editing activity since the last snapshot.
- After submit, every open editor becomes read-only within **2 s**.
- Status texts, exactly: `Saved` · `Saving…` · `Offline: your changes are kept on this computer and will sync` · `Read-only: submitted for review`.
- Task report editors: the task owner, and a manager for whom `isManagementRole(role) && canAccessAssignment(user, assignmentId) && canManageUser(user, ownerId)` holds (today's rule, `app.js` route `PATCH …/contribution`). There is no task co-worker table today, so co-workers are not in scope until one exists. Read-only: the task reviewer and anyone else for whom `canAccessAssignment` holds. Everyone else is refused.
- Report owner (`documents.owner_id`) for a task report = `assignment_tasks.owner_id`, and it follows reassignment. Only the owner or that authorised manager may change template, restore a snapshot, or submit.
- Images are never stored as base64 in a document. Uploads are capped at **25 MB**; allowed types are png, jpeg, gif and webp.
- Lexical stays for assignment reports, research reports and minutes until plans 2–4.
- Section ids are UUIDs created by `@tiptap/extension-unique-id` on `reportSection` nodes.
- Yjs fragment name: `default`. Document name used by the provider: `document:<documents.id>`.

## Review Focus

1. **Session token expires mid-edit (JWT `8h`):** typed text is kept and the user is asked to sign in again. After signing in, edits sync. The test is in Task 8.
2. **Same user, two tabs:** both tabs' edits merge, and neither tab overwrites the other. The test is in Task 12 (A3b).
3. **Large document (about 2 MB of text, 40 sections):** a store completes in under 1 s and typing stays responsive. The test is in Task 5.
4. **Task reassigned while open:** the previous owner becomes read-only (unless they are an authorised manager) and the new owner can edit. The test is in Task 4.
5. **Pasting unsafe HTML (Word or web, `<img onerror>`, `javascript:` links):** it is stripped. Stored `html` and `content_json` contain no script, event handlers or unsafe URLs. The test is in Task 3.

---

## File structure

| File | Responsibility |
|---|---|
| `backend/migrations/20261207_01_live_documents.sql` | New tables plus the task lock trigger |
| `backend/src/production-migration-plan.js` | Register the migration with its sha256 |
| `backend/src/live-documents/schema/report-section.js` | `reportSection` Tiptap node |
| `backend/src/live-documents/schema/comment-anchor.js` | `commentAnchor` Tiptap mark |
| `backend/src/live-documents/schema/extensions.js` | `reportExtensions(options)`: the one extension list used by browser and server |
| `backend/src/live-documents/schema/template-mapping.js` | Pure functions: build a document from a template, propose a template-change mapping |
| `backend/src/live-documents/render.js` | Server conversions JSON ↔ HTML/text/Yjs, sanitising |
| `backend/src/live-documents/document-service.js` | Create documents, access decisions, section sync, snapshots, edit log |
| `backend/src/live-documents/collab.js` | `createCollabServer(options)`: Hocuspocus configuration |
| `backend/src/collab-server.js` | Process entry: starts collab on `COLLAB_PORT` (8010) |
| `backend/src/live-documents/routes.js` | `registerLiveDocumentRoutes(app)`: REST endpoints |
| `backend/src/app.js` | One line registering the routes, and the raw body parser for assets |
| `backend/test/support/live-db.js` | Creates and drops an isolated test database |
| `backend/test/live-*.test.js` | Behaviour tests against a real database |
| `src/modules/live-document/LiveDocumentEditor.tsx` | Tiptap editor, provider, IndexedDB, handle |
| `src/modules/live-document/ConnectionStatus.tsx` | Status badge and presence avatars |
| `src/modules/live-document/TemplateChangeDialog.tsx` | Template-change preview and confirm |
| `src/modules/live-document/liveDocumentApi.ts` | REST client for `/api/documents…` |
| `src/modules/assignments/components/TaskReportSectionPanel.tsx` | Mount the live editor for task reports |
| `vite.config.ts` | Alias `@live-schema` and dedupe `@tiptap/core`, `@tiptap/pm`, `yjs` |
| `docker-compose.production.yml`, `nginx.conf`, `Start_App2.bat`, `.claude/launch.json` | Run and route the collab service |
| `e2e/` + `playwright.config.ts` | Acceptance tests A1–A11 |
| `backend/scripts/migrate-task-reports-to-live-documents.js` | Task report content migration (dry-run and real) |

The shared schema lives in `backend/` so the Docker `api` build context (`./backend`) contains it. The
frontend imports it through the Vite alias. The dedupe setting makes sure one copy of Tiptap and Yjs is loaded.

---

### Task 1: Test database support and Playwright scaffold

**Files:**
- Create: `backend/test/support/live-db.js`, `backend/test/live-db-support.test.js`, `playwright.config.ts`, `e2e/support/stack.ts`, `e2e/smoke.spec.ts`
- Modify: `package.json` (devDependency `@playwright/test@^1.65`, script `"e2e": "playwright test"`), `.gitignore` (`test-results/`, `playwright-report/`)

**Interfaces:**
- Produces: `createLiveTestDatabase(): Promise<{ url: string, pool: pg.Pool, drop(): Promise<void> }>`. It reads `TEST_DATABASE_ADMIN_URL` (a superuser connection to the `postgres` DB), creates `app2_test_<random>`, and applies `loadProductionMigrationPlan()` (baseline and every migration in order). Without `TEST_DATABASE_ADMIN_URL` it calls `t.skip('TEST_DATABASE_ADMIN_URL not set')` through the exported `requireLiveDb(t)`.
- Produces: `seedUsers(pool): Promise<Record<'owner'|'manager'|'reviewer'|'member'|'outsider', {id, email, password, role}>>`. These are test users with generated passwords, written to `e2e/.seed.json` (git-ignored) for Playwright.
- Produces: `seedTask(pool, users): Promise<{ assignmentId, taskId }>`. An assignment whose members are owner, reviewer and member; a task owned by owner, with reviewer as its reviewer, in `Draft`.
- Produces (e2e): `startStack()` in `e2e/support/stack.ts` starts the API (8100), collab (8110) and Vite (5273) against the test DB, and `loginAs(page, role)` stores the session token the same way the app does (`storedSessionToken()` in `src/api.ts`).

- [ ] **Step 1:** Write `backend/test/live-db-support.test.js`: `test('creates an isolated database with the migration ledger')`. Assert that `SELECT count(*) FROM public.redesy_schema_migrations` > 0, and that after `drop()` the database name no longer appears in `pg_database`.
- [ ] **Step 2:** Run `npm.cmd --prefix backend test`. Expected: the new test FAILS (module not found), or SKIPS if `TEST_DATABASE_ADMIN_URL` is unset. Set it to a local superuser URL and run again: it FAILS.
- [ ] **Step 3:** Implement `live-db.js` (`createLiveTestDatabase`, `requireLiveDb`, `seedUsers`, `seedTask`). Hash passwords with `bcryptjs` as the app does.
- [ ] **Step 4:** Run `npm.cmd --prefix backend test`. Expected: PASS, and every existing test is still green.
- [ ] **Step 5:** Add the Playwright scaffold: `e2e/smoke.spec.ts` logs in as owner and expects the dashboard heading. Run `npx.cmd playwright install chromium`, then `npm.cmd run e2e`. Expected: 1 passed.
- [ ] **Step 6:** Commit: `test: add isolated test database and Playwright scaffold`.

### Task 2: Live documents migration

**Files:**
- Create: `backend/migrations/20261207_01_live_documents.sql`, `backend/test/live-documents-migration.test.js`
- Modify: `backend/src/production-migration-plan.js` (append `['20261207_01_live_documents.sql', '<sha256>']`)

**Interfaces:**
- Produces the tables in spec §7.2 exactly, plus these exact constraints:
  - `documents.kind` CHECK in (`task_report`,`assignment_report`,`research_report`,`meeting_minutes`); `entity_type` VARCHAR(40); UNIQUE(`kind`,`entity_type`,`entity_id`); `owner_id` UUID NOT NULL REFERENCES users; `template_id` UUID NULL REFERENCES document_templates; `locked` BOOLEAN NOT NULL DEFAULT FALSE; `schema_version` INTEGER NOT NULL DEFAULT 1.
  - `document_state.ydoc` BYTEA NOT NULL.
  - `document_sections` PK `id` UUID (supplied, not generated), `removed_at` TIMESTAMPTZ NULL.
  - `document_snapshots` UNIQUE(`document_id`,`number`); `reason` CHECK in (`submit`,`approve`,`template_change`,`restore`,`manual`,`periodic`,`migration`).
  - `document_edit_log` PK(`document_id`,`user_id`,`session_started_at`).
- Produces the trigger `assignment_tasks_document_lock`: AFTER UPDATE OF `contribution_status`, `status`, `owner_id` ON `assignment_tasks`. It sets `documents.locked = (NEW.contribution_status <> 'Draft' OR NEW.status IN ('Completed','Blocked'))` and `documents.owner_id = NEW.owner_id` for `kind='task_report' AND entity_id=NEW.id`, then `pg_notify('document_status', documents.id::text)`.

- [ ] **Step 1:** Write tests: `test('task status change locks its document and notifies')`. It LISTENs on `document_status`, sets the task's `contribution_status='Ready for Integration'`, and asserts `locked=true` plus one notification carrying the document id. `test('owner reassignment updates report owner')`. `test('duplicate document for one task is refused')`, which expects unique violation code `23505`.
- [ ] **Step 2:** Run them. Expected: FAIL (relation "documents" does not exist).
- [ ] **Step 3:** Write the migration, compute its sha256 (uppercase hex, as the plan's other entries), and register it.
- [ ] **Step 4:** Run them. Expected: PASS. Also run `node backend/src/migrate-production.js --help` (or the existing check) to confirm the ledger still validates.
- [ ] **Step 5:** Commit: `feat(db): add live documents tables and task lock trigger`.

### Task 3: Shared document schema and server rendering

**Files:**
- Create: `backend/src/live-documents/schema/report-section.js`, `comment-anchor.js`, `extensions.js`, `backend/src/live-documents/render.js`, `backend/test/live-render.test.js`
- Modify: `backend/package.json` (dependencies `@tiptap/core`, `@tiptap/starter-kit`, `@tiptap/extension-table`, `@tiptap/extension-unique-id`, `@tiptap/html`, `@hocuspocus/transformer`, `yjs`, `happy-dom`, all at the versions in the Tech Stack)

**Interfaces:**
- Produces: `ReportSection`, a Tiptap `Node` named `reportSection`, group `block`, content `sectionTitle block+`, attrs `{ sectionId: string|null, templateKey: string|null }`, isolating. HTML: `<section data-report-section data-section-id data-template-key>`.
- Produces: `SectionTitle`, a node named `sectionTitle`, content `inline*`, rendered as `<h2 data-section-title>`. The outline reads its text.
- Produces: `CommentAnchor`, a Mark named `commentAnchor`, attrs `{ commentId: string }`, rendered as `<span data-comment-id>`.
- Produces: `reportExtensions({ collaboration?: boolean }): Extension[]`. StarterKit (with `undoRedo: false` when `collaboration`), Table set, Link (protocols http, https, mailto), Image (src must be `/api/documents/<id>/assets/<assetId>` or https), TextAlign, Underline, `UniqueID.configure({ types: ['reportSection'], attributeName: 'sectionId' })`, ReportSection, SectionTitle, CommentAnchor.
- Produces in `render.js`:
  - `jsonToHtml(json): string`, sanitised with the existing `sanitizeTaskReportHtml` allow-list extended with the `section`, `data-section-id` and `data-comment-id` attributes.
  - `jsonToText(json): string`, with sections separated by blank lines.
  - `htmlToJson(html): object`, through `@tiptap/html` using happy-dom. It wraps loose top-level content into a `reportSection` titled `Not placed` when the input has no sections.
  - `jsonToYdocState(json): Uint8Array` and `ydocStateToJson(state: Uint8Array): object`, through `TiptapTransformer` with fragment `default`.
  - `listSections(json): { sectionId, title, templateKey, position }[]`.

- [ ] **Step 1:** Write tests:
  - round trip `htmlToJson(jsonToHtml(doc))` deep-equals `doc` for a fixture with 3 sections, a table with merged cells, a list, a link and an asset image;
  - `jsonToYdocState` → `ydocStateToJson` round-trips the same fixture;
  - `listSections` returns titles and positions 0..2;
  - **Review Focus 5:** `htmlToJson('<p><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a></p>')`, rendered with `jsonToHtml`, contains neither `onerror` nor `javascript:`;
  - a base64 `<img src="data:image/png;base64,…">` is dropped by `htmlToJson` (assets come only via upload).
- [ ] **Step 2:** Run `npm.cmd --prefix backend test`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the schema files and `render.js`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(live-docs): shared report schema and server rendering`.

### Task 4: Document service (access, creation, sections, snapshots)

**Files:**
- Create: `backend/src/live-documents/document-service.js`, `backend/src/live-documents/schema/template-mapping.js`, `backend/test/live-document-service.test.js`, `backend/test/live-template-mapping.test.js`

**Interfaces:**
- Consumes: Task 2 tables; Task 3 `jsonToYdocState`, `jsonToHtml`, `jsonToText`, `listSections`; `canAccessAssignment`, `canManageUser`, `isManagementRole` (existing).
- Produces (`template-mapping.js`, pure, no DB):
  - `documentFromTemplate(templateSections: {key,title}[]): object`. A ProseMirror JSON doc with one `reportSection` per template section (`templateKey` = key, `sectionId` = `crypto.randomUUID()`, `sectionTitle` = title, one empty paragraph). With an empty template list it returns one untitled section ("Blank document").
  - `proposeTemplateMapping(current: {sectionId,title,templateKey}[], target: {key,title}[]): { sectionId, title, targetKey: string|null }[]`. It matches on `templateKey === key` first, then on normalised title (lower-case, whitespace collapsed, `&` → `and`). Each target is used at most once, and anything unmatched gets `targetKey: null` ("Not placed").
  - `applyTemplateMapping(doc: object, mapping, target): object`. It returns the new document: target sections in template order, each holding the content of the current sections mapped to it (in their original order, with headings of merged sections kept as bold paragraphs), and a final `Not placed` section for `targetKey: null` rows, but only if non-empty. No text is ever dropped.
- Produces (`document-service.js`):
  - `getOrCreateTaskReportDocument(user, assignmentId, taskId, { templateId }?): Promise<DocumentRow>`. It enforces the edit rule, creates the `documents` row (`owner_id` = task owner) and `document_state` from `documentFromTemplate` on first call, and returns the existing row after that.
  - `documentAccess(user, documentId): Promise<'edit'|'read'|'none'>`. This implements the Global Constraints rule, and returns `'read'` when `documents.locked`.
  - `isReportOwnerOrManager(user, documentRow): Promise<boolean>`.
  - `storeDocumentState(documentId, state: Uint8Array, editorUserIds: string[]): Promise<void>`. In one transaction it upserts `document_state` (`ydoc`, `content_json`, `content_text`, `html`, `updated_by` = last editor), syncs `document_sections` (inserts new ids, updates title and position, sets `removed_at` for vanished ids), and upserts `document_edit_log`. After commit it calls `maybePeriodicSnapshot`.
  - `createSnapshot(documentId, reason, userId): Promise<{ id, number, html }>`.
  - `maybePeriodicSnapshot(documentId): Promise<boolean>`. It snapshots when the last snapshot is older than 30 minutes and `document_state.updated_at` is newer than it.

- [ ] **Step 1:** Write mapping tests (`live-template-mapping.test.js`):
  - keys match: `[{templateKey:'findings'}]` → `targetKey 'findings'`;
  - title match `"Key Findings"` ↔ `"key  findings"`;
  - an unmatched section → `null`, and `applyTemplateMapping` puts its text under `Not placed`;
  - `jsonToText(applied)` contains every word of `jsonToText(original)` (a property check over 50 random docs from a seeded generator);
  - two sections mapped to one target keep their order.
- [ ] **Step 2:** Write service tests (`live-document-service.test.js`, real DB from Task 1):
  - owner → `'edit'`; authorised manager → `'edit'`; reviewer → `'read'`; member → `'read'`; outsider → `'none'`;
  - after `contribution_status='Ready for Integration'` the owner → `'read'`;
  - **Review Focus 4:** reassign `owner_id` to `member`: old owner → `'read'`, member → `'edit'`, and `documents.owner_id` = member;
  - `getOrCreateTaskReportDocument` twice → same id, one row;
  - `storeDocumentState` with 3 sections then 2 → one `removed_at` set; `content_text` contains the typed words;
  - the periodic snapshot is taken only when the last one is more than 30 min old (set `created_at` back in the test);
  - **Review Focus 3:** `storeDocumentState` of a 2 MB, 40-section document completes in under 1000 ms.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Implement `template-mapping.js` and `document-service.js`.
- [ ] **Step 5:** Run both. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(live-docs): document service, access rules and template mapping`.

### Task 5: Collab sync service

**Files:**
- Create: `backend/src/live-documents/collab.js`, `backend/src/collab-server.js`, `backend/test/live-collab.test.js`
- Modify: `backend/package.json` (dependencies `@hocuspocus/server`, `@hocuspocus/extension-database`; devDependency `@hocuspocus/provider`, `ws`; script `"collab": "node src/collab-server.js"`), `backend/src/config.js` (`collabPort` from `COLLAB_PORT`, default 8010)

**Interfaces:**
- Consumes: Task 4 `documentAccess`, `storeDocumentState`; Task 3 `ydocStateToJson` (not needed in the hot path).
- Produces: `createCollabServer({ port, debounce = 2000, maxDebounce = 10000 }): Hocuspocus`.
  - `onAuthenticate({ token, documentName, connectionConfig })`: it verifies the JWT exactly as `authenticate` in `auth.js` (same issuer, audience, `token_version`, active user, `must_change_password` refused). It parses `document:<uuid>`, calls `documentAccess`, throws on `'none'`, sets `connectionConfig.readOnly = access !== 'edit'`, and returns `{ user: { id, name } }`.
  - Database extension `fetch` reads `document_state.ydoc`. `store` calls `storeDocumentState(id, state, editorUserIds)`, where `editorUserIds` comes from an `onChange` tracker keyed by document.
  - LISTEN `document_status` on a dedicated pg client. On a notification, for every connection to that document it re-evaluates `documentAccess`, closes connections that are now `'none'`, and sets `readOnly` on the rest. Implementation choice: close with code 4403 and let the provider reconnect, which re-runs `onAuthenticate`.
  - The process entry (`collab-server.js`) listens on `config.collabPort` and handles SIGTERM by calling `server.destroy()`, which flushes stores.

- [ ] **Step 1:** Write tests (real DB, server on a random port, `HocuspocusProvider` with `WebSocketPolyfill: ws`):
  - the owner types into the Y.XmlFragment `default`; after ≤ 3 s, `document_state.content_text` contains the text;
  - the reviewer's provider is read-only: an update it applies locally never reaches `document_state`, and the server copy is unchanged (A8);
  - an invalid token is refused (`onAuthenticationFailed` fires);
  - setting `contribution_status='Ready for Integration'` makes the owner's next update be refused within 2 s;
  - `server.destroy()` with pending edits leaves them stored.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `collab.js` and `collab-server.js`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(live-docs): Hocuspocus collab service with JWT and lock enforcement`.

### Task 6: REST endpoints

**Files:**
- Create: `backend/src/live-documents/routes.js`, `backend/test/live-routes.test.js`
- Modify: `backend/src/app.js`: call `registerLiveDocumentRoutes(app)` next to the other `register…Routes` calls, and add `/api/documents/:id/assets` to the raw-body map (`express.raw`, limit `25mb`, types png/jpeg/gif/webp).

**Interfaces** (all `authenticate`d; JSON bodies under the standard 1 MB parser):
- `POST /api/assignments/:assignmentId/tasks/:taskId/report-document` with body `{ templateId?: uuid }`. Calls `getOrCreateTaskReportDocument` and returns `201` or `200` with `DocumentView`.
- `GET /api/documents/:id` returns `DocumentView = { id, kind, title, ownerId, templateId, locked, access: 'edit'|'read', sections: {id,title,position,ownerId,status}[], collabUrl: '/collab', documentName: 'document:<id>' }`. Gives `403` when access is `'none'`.
- `PATCH /api/documents/:id/sections/:sectionId` with body `{ ownerId?: uuid|null, status?: 'Not Started'|'In Progress'|'Ready'|'Needs Changes'|'Complete' }`. Changing `ownerId` requires the report owner or manager; changing `status` requires edit access.
- `POST /api/documents/:id/template-change` with body `{ templateId: uuid }`. Report owner or manager only, and `409` when locked. It creates a `template_change` snapshot, sets `template_id`, and returns `{ snapshotId, templateSections: {key,title}[] }`. The client then applies the mapping (Task 9).
- `GET /api/documents/:id/snapshots` returns `{ id, number, reason, createdBy, createdAt }[]`.
- `GET /api/documents/:id/snapshots/:snapshotId` returns `{ contentJson, html }`.
- `POST /api/documents/:id/snapshots` with body `{ reason: 'manual' }` requires edit access and returns `{ id, number }`.
- `POST /api/documents/:id/snapshots/:snapshotId/restore`. Report owner or manager only, and `409` when locked. It records a `restore` snapshot of the current state and returns `{ contentJson }`, which the client applies as one transaction.
- `POST /api/documents/:id/assets` with a raw body and `Content-Type` header. Requires edit access. It stores to `config.uploadDir/documents/<id>/<sha256>`, writes `document_assets`, and returns `{ id, url: '/api/documents/<id>/assets/<assetId>' }`. Gives `415` for other types and `413` over 25 MB.
- `GET /api/documents/:id/assets/:assetId` requires read access and streams the file with its mime type.
- `POST /api/documents/:id/submit-snapshot`. Report owner or manager only. It takes a `submit` snapshot from the current `document_state` and returns `{ snapshotId, html }`. (The task workflow call happens in Task 10.)

- [ ] **Step 1:** Write route tests with the app on a random port and real tokens from `createToken`. Cover: create is idempotent; the `403` matrix for owner/manager/reviewer/member/outsider on each write route; `409` on template-change and restore when locked; asset `415`/`413`; asset GET by an outsider gives `403`; `submit-snapshot` html equals `jsonToHtml(state)`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `routes.js` and the `app.js` wiring.
- [ ] **Step 4:** Run the whole backend suite. Expected: PASS, with no existing tests broken.
- [ ] **Step 5:** Commit: `feat(live-docs): REST endpoints for documents, templates, snapshots and assets`.

### Task 7: Run and route the collab service

**Files:**
- Modify: `docker-compose.production.yml` (service `collab`: `build: ./backend`, `command: ["node","src/collab-server.js"]`, the same database and JWT environment as `api`, `COLLAB_PORT: 8010`, a healthcheck on TCP 8010, `depends_on: db`; `web` depends on `collab`); `nginx.conf` (`location /collab/ { proxy_pass http://collab:8010/; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 3600s; }`); `Start_App2.bat` (a third check-and-start block for port 8010, `npm.cmd start` → `node src/collab-server.js`, following the existing API block's pattern); `.claude/launch.json` (entry `app2-collab`, port 8010); `vite.config.ts` (`server.proxy['/collab'] = { target: 'ws://127.0.0.1:8010', ws: true }`)
- Modify: `HOST_DEPLOYMENT.md` (a short section on the collab service, the port and the WebSocket proxy requirement)

- [ ] **Step 1:** Run `docker compose -f docker-compose.production.yml config`. Expected: it is valid and lists `collab`.
- [ ] **Step 2:** Start the dev stack with `Start_App2.bat`. Expected: the summary shows API, frontend and collab as healthy. `node -e "new (require('ws'))('ws://127.0.0.1:5173/collab').on('open',()=>{console.log('ok');process.exit(0)})"` prints `ok` (through the Vite proxy).
- [ ] **Step 3:** Commit: `chore: run and proxy the collab service in dev and production`.

### Task 8: Live document editor component

**Files:**
- Create: `src/modules/live-document/LiveDocumentEditor.tsx`, `ConnectionStatus.tsx`, `liveDocumentApi.ts`, `live-document.css`, `e2e/live-editor.spec.ts`
- Modify: `package.json` (dependencies `@tiptap/react`, `@tiptap/core`, `@tiptap/starter-kit`, `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret`, `@tiptap/extension-table`, `@tiptap/extension-unique-id`, `@hocuspocus/provider`, `yjs`, `y-indexeddb`), `vite.config.ts` (alias `@live-schema` → `backend/src/live-documents/schema`, `resolve.dedupe: ['@tiptap/core','@tiptap/pm','yjs','y-prosemirror']`)

**Interfaces:**
- Consumes: Task 3 `reportExtensions`; Task 6 `GET /api/documents/:id`, `POST …/assets`.
- Produces: `<LiveDocumentEditor documentId user={{id,name,colour}} token onStatus? onSectionsChange? ref />`.
  - Internals: `new Y.Doc()`, `new IndexeddbPersistence('app2-doc:'+id, ydoc)` started **before** the provider, then `new HocuspocusProvider({ url: location.origin.replace(/^http/,'ws') + '/collab', name: 'document:'+id, document: ydoc, token })`, and `useEditor({ extensions: [...reportExtensions({collaboration:true}), Collaboration.configure({document: ydoc, field: 'default'}), CollaborationCaret.configure({provider, user})] , editable: access==='edit' })`.
  - Handle (`LiveDocumentEditorHandle`) keeps the names the toolbars already call: `focus()`, `executeCommand(name, argument?)` (same command names as `App2LexicalReportEditorHandle`: bold, italic, underline, strikeThrough, justify*, formatBlock h2/h3/h4/p/blockquote, insertUnorderedList, insertOrderedList, indent, outdent, createLink, unlink, insertTable, addRowAfter, deleteRow, addColumnAfter, deleteColumn, mergeCells, splitCell, toggleHeaderRow, deleteTable, undo, redo, removeFormat), `insertImageFile(file: File): Promise<boolean>` (uploads, then inserts the URL), `insertHTML(html)` (`editor.commands.insertContent(html)`, which Tiptap parses with the same schema, so unknown markup is dropped), `find`/`replace`/`replaceAll` (same signatures as today), `getSections(): {sectionId,title}[]`, and `applyDocument(json, origin: 'template'|'restore')` (replaces the content in one transaction).
  - Status: `Saved` when the provider is synced and has no unsynced changes; `Saving…` while there are unsynced changes; `Offline: your changes are kept on this computer and will sync` when disconnected; `Read-only: submitted for review` when access is `'read'` because of a lock. Presence avatars come from awareness.
  - Paste handling: image files and data URIs are uploaded and inserted as assets; HTML goes through the schema (Review Focus 5).
  - Token expiry (**Review Focus 1**): on `authenticationFailed` it shows "Your session has ended. Sign in again to keep syncing; your changes are kept on this computer." It keeps IndexedDB and reconnects with the new token after sign-in.
- [ ] **Step 1:** Write `e2e/live-editor.spec.ts` against a seeded task document opened through a temporary dev-only route `/dev/live-document/:id` (removed in Task 10):
  - typing shows `Saving…` then `Saved`, and the DB has the text (A1);
  - **Review Focus 1:** with the stored token replaced by an expired one, typing shows the session-ended message, the text stays in the page and in IndexedDB, and after logging in again it reaches the DB;
  - pasting a 3 MB PNG stores one `document_assets` row and leaves `document_state.ydoc` under 50 KB (A6).
- [ ] **Step 2:** Run `npm.cmd run e2e -- live-editor`. Expected: FAIL.
- [ ] **Step 3:** Implement the component, the status component and the API client.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(live-docs): live document editor with offline copy and status`.

### Task 9: Template change dialog and version history

**Files:**
- Create: `src/modules/live-document/TemplateChangeDialog.tsx`, `src/modules/live-document/VersionHistoryPanel.tsx`, `e2e/template-change.spec.ts`

**Interfaces:**
- Consumes: Task 4 `proposeTemplateMapping`, `applyTemplateMapping` (through `@live-schema`); Task 6 `POST /template-change`; Task 8 `getSections()`, `applyDocument()`.
- Produces: `<TemplateChangeDialog documentId templates={{id,name,sections}[]} editorRef onDone />`. It shows one row per current section: title → a select of the target sections plus `Not placed`, preset by `proposeTemplateMapping`, with a count of words in each row. On confirm it calls the route (snapshot plus template id) and then `editorRef.applyDocument(applyTemplateMapping(currentJson, mapping, target), 'template')`. It shows "Template changed. Undo" with an undo action that restores the snapshot through the restore route. The dialog follows the existing pop-up dialog style (`6e20850`).
- Produces: `<VersionHistoryPanel documentId editorRef canRestore />`. It lists snapshots (number, reason, author, time), previews one read-only (its `html`), has a **Save a version** button (manual snapshot, any editor), and a **Restore** button (shown only when `canRestore`, meaning report owner or manager, not locked) that calls the restore route and then `editorRef.applyDocument(contentJson, 'restore')`.
- [ ] **Step 1:** Write `e2e/template-change.spec.ts` (A5): with text in every section, change template. The preview rows match the mapping, after confirming every original word is in the document, unmatched text is under `Not placed`, a second browser connected to the same document shows the new structure within 2 s, and Undo restores the original text exactly. Also cover version history: Save a version, then edit, then Restore gives the saved text back in both browsers; a member (read-only) does not see Restore.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement the dialog and the panel.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(live-docs): template change preview with Not placed section and undo`.

### Task 10: Task reports on the live editor

**Files:**
- Modify: `src/modules/assignments/components/TaskReportSectionPanel.tsx` (mount point, line ~130). For task reports, `TaskSectionWorkspace` renders `LiveDocumentEditor` instead of `App2LexicalReportEditor` when `workspaceVariant === "task-report"`. The task-report-only autosave timers, `beforeunload`, conflict state and `localStorage` template preference (`taskReportTemplatePreferenceKey`) are bypassed for task reports. The outline comes from `onSectionsChange`; the template picker opens `TemplateChangeDialog`; Import (DOCX/PDF) uses `insertHTML` on the server-converted HTML; the Save Draft button is removed for task reports and `ConnectionStatus` takes its place.
- Modify: the submit handler for task reports. It calls `POST /api/documents/:id/submit-snapshot`, then the existing `PATCH /api/assignments/:id/tasks/:taskId/contribution` with `{ reportMode: 'blank', blankContent: html, contributionStatus: 'Ready for Integration', …existing reviewer fields }`, so the reviewer preview, PDF, notifications and repository records work unchanged. The Task 2 trigger then locks the document.
- Modify: the task review decision route in `backend/src/app.js` (the `contribution-review` handler). When the decision approves the report, call `createSnapshot(documentId, 'approve', reviewerId)` for the task's document inside the same request, after the decision is saved.
- Add `VersionHistoryPanel` to the task report ribbon (a "Versions" button).
- Remove: the `/dev/live-document/:id` route from Task 8.
- Create: `e2e/task-report.spec.ts`

- [ ] **Step 1:** Write `e2e/task-report.spec.ts`:
  - the owner opens a task, picks a template, types in two sections, and reloads: the text is there with no Save button;
  - submit: the reviewer's view and the PDF download contain the typed text, and the owner's open editor shows `Read-only: submitted for review` within 2 s (A7);
  - the reviewer requests changes, and the owner can edit again;
  - the reviewer approves, and an `approve` snapshot exists whose html contains the text;
  - a member opening the task report gets a read-only editor (A11).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement the wiring.
- [ ] **Step 4:** Run `npm.cmd run e2e` (all specs) and `npm.cmd --prefix backend test`. Expected: all PASS. Also run `npm.cmd run build`. Expected: no type errors.
- [ ] **Step 5:** Commit: `feat(tasks): task reports use the live collaborative editor`.

### Task 11: Task report content migration

**Files:**
- Create: `backend/scripts/migrate-task-reports-to-live-documents.js`, `backend/test/live-task-migration.test.js`
- Modify: `backend/package.json` (script `"migrate:task-reports": "node scripts/migrate-task-reports-to-live-documents.js"`)

**Interfaces:**
- Consumes: Task 3 `htmlToJson`, `jsonToText`, `jsonToYdocState`; Task 4 `createSnapshot`.
- Produces: the CLI `--dry-run` (default) or `--apply`. For each `assignment_tasks` row that has report content and no `documents` row:
  - when `report_mode='blank'`: `blank_content` becomes sections split at `h1`/`h2` headings (content before the first heading goes in an untitled first section);
  - otherwise: one section per non-empty fixed column, in this order and with these titles: `Work completed` (`contribution_summary`), `Evidence reviewed` (`evidence_reviewed`), `Findings` (`contribution_findings`), `Recommendations` (`contribution_recommendations`), `Challenges or limitations` (`contribution_challenges`), `Next actions` (`contribution_next_actions`).
  - Base64 images are written to `document_assets` and their `src` replaced before conversion.
  - It writes a `migration` snapshot whose `html` is the **original** stored HTML.
  - Check: normalised `jsonToText(new)` must equal the normalised text of the original HTML (whitespace collapsed). Mismatches are listed in `backend/diagnostics/task-report-migration-<timestamp>.json` and the document is created with a `migration_flag` note in its snapshot.
  - It is idempotent: a second run creates nothing.
- [ ] **Step 1:** Write tests: a fixed-column task gives 6 sections in that order with exact text; a blank-mode task with 3 headings gives 3 sections; a base64 image becomes one asset; the dry run writes nothing; the second `--apply` creates 0 documents; for a mismatch fixture (an unsupported nested table) the task is flagged and the original is kept in the snapshot.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS. Then restore a `pg_dump` of the design database into a new database `app2_migration_rehearsal`, run `--dry-run` and then `--apply` against it (never against the design database in this plan), and record the counts and the number of flagged tasks in the commit message.
- [ ] **Step 5:** Commit: `feat(live-docs): task report content migration with text verification`.

### Task 12: Acceptance suite for task reports

**Files:**
- Create: `e2e/acceptance-task-reports.spec.ts`

Spec §10 tests not already covered above:
- [ ] **Step 1:** Write the tests:
  - **A1:** type, wait 3 s, close the browser context; the DB has the text.
  - **A2:** `context.setOffline(true)`, type, close the page, reopen online; the text appears and reaches the DB.
  - **A3:** owner and manager type in the same section at the same moment (500 characters each); both texts are present in the DB.
  - **A3b (Review Focus 2):** the same user in two tabs; both edits are kept.
  - **A4:** kill the collab process mid-typing (`stack.restartCollab()`); the status shows Offline, then Saved; no characters are lost.
  - **A10:** export to Word and PDF after editing; the text and section headings match the document.
- [ ] **Step 2:** Run `npm.cmd run e2e`. Expected: these FAIL only where behaviour is missing. Fix the owning component (the editor or collab), keeping each fix in its owning file.
- [ ] **Step 3:** Run the full suite: `npm.cmd run e2e` and `npm.cmd --prefix backend test`. Expected: all PASS, three times in a row (flakiness check).
- [ ] **Step 4:** Commit: `test: acceptance suite for live task reports`.
