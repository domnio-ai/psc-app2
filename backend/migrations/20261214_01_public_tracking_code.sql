-- The public can track what they sent with "Talk to us": each submission gets a private tracking
-- code (only its SHA-256 hash is kept), given once to the sender with the reference.
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS tracking_code_hash VARCHAR(64);
