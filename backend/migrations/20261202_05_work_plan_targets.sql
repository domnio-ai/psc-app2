BEGIN;

-- Feature 7: annual work plan targets per directorate. Assignments and research projects are
-- linked to a target; progress is counted from linked work that is actually completed.
CREATE TABLE IF NOT EXISTS work_plan_targets(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_year INTEGER NOT NULL CHECK(plan_year BETWEEN 2020 AND 2100),
  directorate VARCHAR(160) NOT NULL,
  code VARCHAR(24) NOT NULL,
  title VARCHAR(240) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  measure VARCHAR(240) NOT NULL DEFAULT 'Pieces of work completed',
  target_value INTEGER NOT NULL CHECK(target_value BETWEEN 1 AND 100000),
  due_date DATE,
  owner_id UUID REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'Active' CHECK(status IN('Active','Achieved','Dropped')),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(plan_year, code)
);
CREATE INDEX IF NOT EXISTS work_plan_targets_year_idx ON work_plan_targets(plan_year, directorate);

CREATE TABLE IF NOT EXISTS work_plan_links(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id UUID NOT NULL REFERENCES work_plan_targets(id) ON DELETE CASCADE,
  entity_type VARCHAR(20) NOT NULL CHECK(entity_type IN('assignment','research')),
  entity_id UUID NOT NULL,
  linked_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(target_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS work_plan_links_entity_idx ON work_plan_links(entity_type, entity_id);

COMMIT;
