// Step workspaces (docs/superpowers/specs/2026-12-11-step-workspaces-design.md, 5.4): computed
// fields the list rows carry, so a list runs the same step rules as the record page.
// Each helper returns a SQL select expression over an alias the calling query already has.

/** A task report exists: a live task_report document, or older structured report text. */
export const taskReportStartedSql = (t) => `(
  EXISTS(SELECT 1 FROM documents step_doc WHERE step_doc.kind='task_report' AND step_doc.entity_type='assignment_task' AND step_doc.entity_id=${t}.id)
  OR COALESCE(NULLIF(BTRIM(${t}.contribution_summary),''),NULLIF(BTRIM(${t}.contribution_findings),''),NULLIF(BTRIM(${t}.contribution_recommendations),''),NULLIF(BTRIM(${t}.blank_content),'')) IS NOT NULL
)`

/** Someone has written in the task's live report (its edit log has an entry), or the older report fields hold text. */
export const taskReportWrittenSql = (t) => `(
  EXISTS(SELECT 1 FROM documents wd JOIN document_edit_log wl ON wl.document_id=wd.id WHERE wd.kind='task_report' AND wd.entity_type='assignment_task' AND wd.entity_id=${t}.id)
  OR COALESCE(NULLIF(BTRIM(${t}.contribution_summary),''),NULLIF(BTRIM(${t}.contribution_findings),''),NULLIF(BTRIM(${t}.contribution_recommendations),''),NULLIF(BTRIM(${t}.blank_content),'')) IS NOT NULL
)`

/** Sections of the task's live report: how many hold words, and how many there are. */
export const taskReportSectionCountsSql = (t) => `
  (SELECT COUNT(*) FROM documents cd JOIN document_sections cs ON cs.document_id=cd.id AND cs.removed_at IS NULL
    WHERE cd.kind='task_report' AND cd.entity_type='assignment_task' AND cd.entity_id=${t}.id AND cs.word_count>0)::int report_sections_written,
  (SELECT COUNT(*) FROM documents cd JOIN document_sections cs ON cs.document_id=cd.id AND cs.removed_at IS NULL
    WHERE cd.kind='task_report' AND cd.entity_type='assignment_task' AND cd.entity_id=${t}.id)::int report_sections_total`

/** Counts over an assignment's live (unarchived) tasks. Aggregates only: no task details leak. */
export const assignmentStepCountsSql = (a) => `
  (SELECT COUNT(*) FROM assignment_tasks st WHERE st.assignment_id=${a}.id AND st.archived_at IS NULL AND st.owner_id IS NULL)::int tasks_without_owner_count,
  (SELECT COUNT(*) FROM assignment_tasks st WHERE st.assignment_id=${a}.id AND st.archived_at IS NULL AND st.reviewer_id IS NULL)::int tasks_without_reviewer_count,
  (SELECT COUNT(*) FROM assignment_tasks st WHERE st.assignment_id=${a}.id AND st.archived_at IS NULL AND st.contribution_status IN('Integrated','Accepted'))::int task_reports_approved_count,
  (SELECT COUNT(*) FROM assignment_tasks st WHERE st.assignment_id=${a}.id AND st.archived_at IS NULL AND st.contribution_status='Integrated')::int task_reports_unfinalised_count,
  (SELECT COUNT(*) FROM assignment_tasks st WHERE st.assignment_id=${a}.id AND st.archived_at IS NULL AND st.due_date IS NOT NULL AND (
     (st.contribution_status NOT IN('Integrated','Accepted') AND st.due_date<CURRENT_DATE)
     OR (st.contribution_status IN('Integrated','Accepted') AND st.contribution_ready_at::date>st.due_date)
  ))::int late_task_count`

/** Research: evidence (sources plus linked published repository documents), latest report status, report started. */
export const researchStepCountsSql = (p) => `
  ((SELECT COUNT(*) FROM research_sources ss WHERE ss.project_id=${p}.id)
   + (SELECT COUNT(*) FROM research_knowledge_links skl JOIN knowledge_items sk ON sk.id=skl.knowledge_item_id
      WHERE skl.project_id=${p}.id AND sk.status='Published' AND COALESCE(sk.is_archived,FALSE)=FALSE))::int evidence_count,
  (SELECT sv.status FROM research_report_versions sv WHERE sv.project_id=${p}.id ORDER BY sv.version_number DESC LIMIT 1) latest_report_status,
  (EXISTS(SELECT 1 FROM documents sd WHERE sd.kind='research_report' AND sd.entity_type='research_project' AND sd.entity_id=${p}.id)
   OR EXISTS(SELECT 1 FROM research_report_versions sv WHERE sv.project_id=${p}.id)) report_started`
