-- #161: members report content to the admins. Additive: run once on an existing database,
-- before deploying the matching code (account deletion and data export read this table):
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/161-content-reports.sql
CREATE TABLE content_reports (
  id          UUID        PRIMARY KEY DEFAULT uuidv7(),
  reporter_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('post', 'message', 'user')),
  target_id   UUID        NOT NULL,
  author_id   UUID        NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT        NOT NULL,
  content     TEXT        NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, target_id, reporter_id)
);
CREATE INDEX idx_content_reports_reporter ON content_reports(reporter_id);
CREATE INDEX idx_content_reports_author ON content_reports(author_id);
