-- #181: second factor (authenticator app) and recovery codes.
-- Additions only: the code already deployed ignores these tables. Run once on an existing
-- database, with the direct URL, just before deploying the matching code:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/181-two-factor.sql
BEGIN;
CREATE TABLE user_two_factor (
  user_id    UUID        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret     TEXT        NOT NULL,
  last_step  BIGINT      NOT NULL,
  enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE recovery_codes (
  id      UUID        PRIMARY KEY DEFAULT uuidv7(),
  user_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code    CHAR(64)    NOT NULL,
  used_at TIMESTAMPTZ NULL,
  UNIQUE (user_id, code)
);
COMMIT;
