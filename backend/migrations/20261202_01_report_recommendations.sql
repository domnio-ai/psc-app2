BEGIN;

-- Recommendation tracking: each recommendation from a completed report is followed up by a
-- named PSC officer, who records the progress reported by the receiving institution.
CREATE TABLE IF NOT EXISTS report_recommendations(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type VARCHAR(20) NOT NULL DEFAULT 'other' CHECK(source_type IN('research','assignment','other')),
  source_id UUID,
  source_title VARCHAR(240) NOT NULL,
  recommendation TEXT NOT NULL CHECK(length(btrim(recommendation))>=5),
  target_institution VARCHAR(200) NOT NULL,
  owner_id UUID NOT NULL REFERENCES users(id),
  due_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'Not started' CHECK(status IN('Not started','In progress','Implemented','Not accepted')),
  progress_note TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  implemented_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS report_recommendations_owner_idx ON report_recommendations(owner_id,status);
CREATE INDEX IF NOT EXISTS report_recommendations_source_idx ON report_recommendations(source_type,source_id);
CREATE INDEX IF NOT EXISTS report_recommendations_due_idx ON report_recommendations(due_date) WHERE status IN('Not started','In progress');

CREATE TABLE IF NOT EXISTS report_recommendation_updates(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recommendation_id UUID NOT NULL REFERENCES report_recommendations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS report_recommendation_updates_rec_idx ON report_recommendation_updates(recommendation_id,created_at DESC);

COMMIT;
