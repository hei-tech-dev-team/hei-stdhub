-- #131: when the session last proved its second factor, for sensitive actions.
-- Addition only: the code already deployed ignores it. Run once on an existing database,
-- with the direct URL, just before deploying the matching code:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/131-step-up.sql
ALTER TABLE sessions ADD COLUMN two_factor_at TIMESTAMPTZ NULL;
