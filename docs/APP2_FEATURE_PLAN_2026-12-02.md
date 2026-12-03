# APP2 feature plan — 2 December 2026

Features proposed during the workflow audit, in the order recommended for building.
Each one follows the existing patterns: a SQL migration in `backend/migrations`, routes in
`backend/src`, role checks through the existing scope helpers, an audit-log entry for every
change, notifications through `notify()`, and a screen in the Executive Gold style.

| # | Feature | What it adds | Builds on | Size |
|---|---------|--------------|-----------|------|
| 1 | Notice acknowledgement tracking | Author and managers see who has and hasn't acknowledged a notice; send a reminder to those outstanding | `notice_acknowledgements` (exists), notice detail dialog | S |
| 2 | Recommendation tracking | Each recommendation in a published report becomes a tracked item: owner (ministry/department/officer), due date, status (Not started / In progress / Implemented / Not accepted), evidence of implementation; dashboard of overdue recommendations | Implementation Action Matrix section, `meeting_actions` model, Calendar | M |
| 3 | Research proposal approval | A "Proposal" stage before Planning: concept note, justification, resources; Deputy Director approves, returns or rejects; only approved proposals become active projects | `research_projects.status`, Reviews & Approvals queue | M |
| 4 | Report version compare | Side-by-side or inline differences between two saved versions of a report section | `generated_document_versions`, `research_report_versions`, `task_report_versions` | M |
| 5 | Reviewer comments in the editor | Reviewers anchor comments to a passage; authors reply and resolve; open comments block submission | `generated_document_comments`, Lexical editor | L |
| 6 | Research request intake | Ministries/departments submit research requests (topic, question, urgency, contact); triage queue; accepted requests become proposals | Notice-style intake form, Reviews & Approvals | M |
| 7 | Work plan and performance targets | Annual work plan targets per directorate; assignments and research link to targets; progress per target in Reports | Reports & Analytics, assignments, research | L |
| 8 | References and bibliography | Reusable reference library; cite in reports; generated bibliography section | `generated_document_references`, `research_sources` | M |
| 9 | Data collection instruments | Questionnaires/interview guides attached to a study, versioned, with collection status | Research Evidence tab, repository | M |
| 10 | Project budgets | Budget lines and expenditure per research project/assignment, with variance | Research and assignment workspaces | M |
| 11 | Training and qualifications register | Staff training, certifications and expiry, feeding workload planning | Team & Users | S–M |

Sizes: S ≈ half a day, M ≈ 1–2 days, L ≈ 3+ days of build and test, each verified live.

## Decisions (confirmed 2 December 2026)
- Recommendation tracking: each recommendation is owned by a **named PSC officer**, who records progress reported by the receiving institution; ministries need no APP2 account.
- Research proposals: approved, returned or rejected by the proposer's **Deputy Director**.
- Research request intake: **PSC staff log requests** received by letter or email on the requester's behalf.
- Build all features, starting with 1–3, then 4–5, 6–7 and 8–11.

## Decisions originally needed before building
- **Recommendation tracking (2):** who owns follow-up — the report author, the directorate,
  or a named officer in the receiving ministry (external people have no APP2 account)?
- **Proposal approval (3):** who approves — the requester's Deputy Director, the Director,
  or both in sequence? Does this apply to existing Planning projects?
- **Intake (6):** do external ministries get accounts, or does PSC staff log requests on their behalf?
- **Budgets (10):** which currency/vote heads, and who may edit actuals?

## Also found in the audit (not features — bugs or design questions)
- Document uploads require the reviewer to come from the uploader's own reporting subtree
  (a Deputy Director's document is reviewed by her subordinate). Confirm this is intended.
- Two different users are both named "Dominic Kibet"; pickers cannot tell them apart.
- Test accounts with no supervisor (the Researcher, the System Admin) route approvals to the
  System Admin or cannot schedule meetings until an approver is appointed.

## Status (3 December 2026): all 11 features built, tested live and committed locally
| # | Feature | Where | Commit |
|---|---|---|---|
| 1 | Notice acknowledgement tracking | Notice Board › notice | 0762031 |
| 2 | Recommendation tracking | Reports & Analytics › Recommendations | f539b97 |
| 3 | Research proposal approval | Research Workspace › Proposals | 10d445d |
| 4 | Report version compare | Editors › Review › Compare versions; assignment reader | 303f9d6 |
| 5 | Review comments anchored to passages | Editors › Review › Comments; assignment reader | fc5e381 |
| 6 | Research request intake | Research Workspace › Requests | f03795a |
| 7 | Work plan and performance targets | Reports & Analytics › Work plan | e1cf772 |
| 8 | Reference library, citations, bibliography | Editors › References (research: Insert) | 5db67a4 |
| 9 | Data collection instruments | Research › Evidence | 60c9422 |
| 10 | Project budgets | Assignment and research Overview | 00c7190 |
| 11 | Training and qualifications register | Team & Users › Training | 15ea6e3 |

Budgets (decision 10 above), confirmed 3 December 2026: amounts are Kenya shillings only;
categories are suggestions that can be overridden; the record's lead and managers record
actual spending.

New migrations to run in production (in order, via `npm run db:migrate:production`):
20261202_01 … 20261202_06 and 20261203_01 … 20261203_03. All are pinned in
`backend/src/production-migration-plan.js`.
