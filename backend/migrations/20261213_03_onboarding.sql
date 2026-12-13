-- First sign-in welcome and the dashboard's "Getting started" checklist for new members.
-- Accounts that already exist are treated as already welcomed, so only new members see them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_started_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_welcomed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_checklist_dismissed_at TIMESTAMPTZ;
UPDATE users SET onboarding_started_at=COALESCE(onboarding_started_at,created_at),
  onboarding_welcomed_at=COALESCE(onboarding_welcomed_at,NOW()),
  onboarding_checklist_dismissed_at=COALESCE(onboarding_checklist_dismissed_at,NOW())
  WHERE onboarding_welcomed_at IS NULL;

CREATE TABLE IF NOT EXISTS user_onboarding_steps(
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  step_key VARCHAR(40) NOT NULL,
  done_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(user_id, step_key)
);
