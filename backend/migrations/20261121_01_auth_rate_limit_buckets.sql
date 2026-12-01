CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
  bucket_key text PRIMARY KEY CHECK (bucket_key ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS auth_rate_limit_buckets_updated_at_idx
  ON auth_rate_limit_buckets (updated_at);
