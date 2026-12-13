-- "Handles public feedback" is a responsibility any staff member can hold alongside their role.
-- New feedback is shared among the people who hold it. It replaces the single feedback handler setting.
ALTER TABLE users ADD COLUMN IF NOT EXISTS handles_public_feedback BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE users SET handles_public_feedback=TRUE
  WHERE id=(SELECT public_feedback_handler_id FROM system_settings WHERE id=1);
