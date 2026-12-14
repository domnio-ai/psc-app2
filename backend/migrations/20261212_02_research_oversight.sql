BEGIN;
-- A research project names its oversight manager when it is created, and it can be changed
-- later. Without one, oversight stays with the Research Lead's immediate supervisor.
ALTER TABLE research_projects ADD COLUMN IF NOT EXISTS oversight_id UUID REFERENCES users(id);
COMMIT;
