BEGIN;

-- Feature 10: budget lines with planned and actual spending for research projects and
-- assignments. Amounts are Kenya shillings (KES) unless a line says otherwise.
CREATE TABLE IF NOT EXISTS budget_lines(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type VARCHAR(20) NOT NULL CHECK(entity_type IN('assignment','research')),
  entity_id UUID NOT NULL,
  category VARCHAR(80) NOT NULL,
  description VARCHAR(400) NOT NULL DEFAULT '',
  planned_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK(planned_amount >= 0),
  actual_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK(actual_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'KES',
  created_by UUID NOT NULL REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS budget_lines_entity_idx ON budget_lines(entity_type, entity_id);

COMMIT;
