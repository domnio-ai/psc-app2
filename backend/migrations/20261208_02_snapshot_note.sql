-- A note on a snapshot, e.g. why a migrated task report needs a check (Task 11).
ALTER TABLE document_snapshots ADD COLUMN IF NOT EXISTS note TEXT;
