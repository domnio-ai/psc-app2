BEGIN;
-- A submitted report can be recalled by the person who submitted it until the reviewer acts.
-- The recalled submission keeps its row, marked 'Recalled', so the record of what was sent stays.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname, rel.relname FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid
     WHERE con.contype='c' AND rel.relname IN ('task_report_versions','research_report_versions')
       AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', c.relname, c.conname);
  END LOOP;
END $$;
ALTER TABLE task_report_versions ADD CONSTRAINT task_report_versions_status_check
  CHECK (status IN ('Submitted','Changes Requested','Approved','Rejected','Finalised','Recalled'));
ALTER TABLE research_report_versions ADD CONSTRAINT research_report_versions_status_check
  CHECK (status IN ('Draft','Submitted','Changes Requested','Approved','Rejected','Recalled'));
COMMIT;
