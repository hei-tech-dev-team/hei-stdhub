-- #185: announcement and maintenance mode. Additive: run once on an existing database,
-- before deploying the matching code, which reads this table on every request:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/185-site-notices.sql
CREATE TABLE site_notices (
  name       VARCHAR(20) PRIMARY KEY CHECK (name IN ('announcement', 'maintenance')),
  message    TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
