-- Feedback can be sent anonymously: no name, email or phone is kept, so it cannot be replied to.
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS anonymous BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public_research_submissions DROP CONSTRAINT IF EXISTS public_research_submissions_anonymous_feedback_check;
ALTER TABLE public_research_submissions ADD CONSTRAINT public_research_submissions_anonymous_feedback_check
  CHECK(NOT anonymous OR kind='Feedback');
