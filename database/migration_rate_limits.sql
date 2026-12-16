-- Rate-limit counters shared by every API instance (#136).
CREATE TABLE IF NOT EXISTS rate_limits (
  key      VARCHAR(255) PRIMARY KEY,
  hits     INTEGER      NOT NULL,
  reset_at TIMESTAMPTZ  NOT NULL
);
