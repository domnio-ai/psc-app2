-- Who receives feedback from the public. New feedback is assigned to this person automatically and
-- only they are notified; with no one set, the Director, Deputy Directors and System Admins are told.
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS public_feedback_handler_id UUID REFERENCES users(id) ON DELETE SET NULL;
