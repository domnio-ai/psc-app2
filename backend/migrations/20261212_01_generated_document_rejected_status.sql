BEGIN;
-- A reviewer can reject an assignment or research report outright. The review route stores
-- 'Rejected', which the original status check did not allow, so rejecting failed. The
-- review history records the same decision.
ALTER TABLE generated_documents DROP CONSTRAINT IF EXISTS generated_documents_status_check;
ALTER TABLE generated_documents ADD CONSTRAINT generated_documents_status_check
  CHECK(status IN('Draft','Submitted','Under Review','Changes Requested','Revised','Rejected','Approved','Final'));
ALTER TABLE generated_document_reviews DROP CONSTRAINT IF EXISTS generated_document_reviews_decision_check;
ALTER TABLE generated_document_reviews ADD CONSTRAINT generated_document_reviews_decision_check
  CHECK(decision IN('Submitted','Under Review','Changes Requested','Rejected','Approved','Final'));
COMMIT;
