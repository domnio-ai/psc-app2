BEGIN;

-- Feature 11: staff training and qualifications register, with expiry dates so lapsed or
-- soon-to-lapse certifications can be seen when planning work.
CREATE TABLE IF NOT EXISTS staff_training(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(240) NOT NULL,
  training_type VARCHAR(20) NOT NULL DEFAULT 'Course' CHECK(training_type IN('Course','Certification','Workshop','Conference','Degree','Other')),
  provider VARCHAR(200) NOT NULL DEFAULT '',
  completed_on DATE,
  expires_on DATE,
  certificate_ref VARCHAR(120) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(expires_on IS NULL OR completed_on IS NULL OR expires_on >= completed_on)
);
CREATE INDEX IF NOT EXISTS staff_training_user_idx ON staff_training(user_id);
CREATE INDEX IF NOT EXISTS staff_training_expiry_idx ON staff_training(expires_on) WHERE expires_on IS NOT NULL;

COMMIT;
