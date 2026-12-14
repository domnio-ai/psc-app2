-- Reports written in the live editor are filed in the Document Repository as working drafts,
-- like assignment and task drafts. Their sync jobs use their own kind.
ALTER TABLE repository_sync_queue DROP CONSTRAINT IF EXISTS repository_sync_queue_job_kind_check;
ALTER TABLE repository_sync_queue ADD CONSTRAINT repository_sync_queue_job_kind_check
  CHECK (job_kind IN ('assignment_draft','task_draft','task_report_draft','assignment_report_draft','research_report_draft','live_report_draft'));
