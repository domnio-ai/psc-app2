BEGIN;

-- Keeps an assignment report's live document locked while the report is submitted, under
-- review, approved or final, and its owner in step with the report author; tells the collab server.
CREATE OR REPLACE FUNCTION generated_documents_document_lock_fn() RETURNS trigger AS $$
DECLARE
  doc RECORD;
BEGIN
  FOR doc IN
    UPDATE documents
       SET locked = (NEW.status IN('Submitted','Under Review','Approved','Final')),
           owner_id = COALESCE(NEW.created_by, documents.owner_id),
           updated_at = NOW()
     WHERE kind = 'assignment_report' AND entity_type = 'generated_document' AND entity_id = NEW.id
       AND (documents.locked IS DISTINCT FROM (NEW.status IN('Submitted','Under Review','Approved','Final'))
            OR documents.owner_id IS DISTINCT FROM COALESCE(NEW.created_by, documents.owner_id))
     RETURNING id
  LOOP
    PERFORM pg_notify('document_status', doc.id::text);
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS generated_documents_document_lock ON generated_documents;
CREATE TRIGGER generated_documents_document_lock
  AFTER UPDATE OF status, created_by ON generated_documents
  FOR EACH ROW EXECUTE FUNCTION generated_documents_document_lock_fn();

COMMIT;
