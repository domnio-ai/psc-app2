BEGIN;

-- Keeps a research report's live document locked while its latest version is submitted or
-- approved, and its owner in step with the research lead; tells the collab server.
CREATE OR REPLACE FUNCTION research_report_document_sync(project UUID) RETURNS void AS $$
DECLARE
  doc RECORD;
  is_locked BOOLEAN;
  lead UUID;
BEGIN
  SELECT COALESCE((SELECT v.status IN('Submitted','Approved') FROM research_report_versions v
                    WHERE v.project_id = project ORDER BY v.version_number DESC LIMIT 1), FALSE)
    INTO is_locked;
  SELECT p.lead_id INTO lead FROM research_projects p WHERE p.id = project;
  FOR doc IN
    UPDATE documents
       SET locked = is_locked,
           owner_id = COALESCE(lead, documents.owner_id),
           updated_at = NOW()
     WHERE kind = 'research_report' AND entity_type = 'research_project' AND entity_id = project
       AND (documents.locked IS DISTINCT FROM is_locked
            OR documents.owner_id IS DISTINCT FROM COALESCE(lead, documents.owner_id))
     RETURNING id
  LOOP
    PERFORM pg_notify('document_status', doc.id::text);
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION research_report_versions_document_lock_fn() RETURNS trigger AS $$
BEGIN
  PERFORM research_report_document_sync(NEW.project_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION research_projects_document_owner_fn() RETURNS trigger AS $$
BEGIN
  PERFORM research_report_document_sync(NEW.id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS research_report_versions_document_lock ON research_report_versions;
CREATE TRIGGER research_report_versions_document_lock
  AFTER INSERT OR UPDATE OF status ON research_report_versions
  FOR EACH ROW EXECUTE FUNCTION research_report_versions_document_lock_fn();

DROP TRIGGER IF EXISTS research_projects_document_owner ON research_projects;
CREATE TRIGGER research_projects_document_owner
  AFTER UPDATE OF lead_id ON research_projects
  FOR EACH ROW EXECUTE FUNCTION research_projects_document_owner_fn();

COMMIT;
