-- #183: a member can hide their own account and come back by logging in. Safe for the code
-- already deployed, which ignores the column. Run once on an existing database, before deploying:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/183-deactivated-accounts.sql
ALTER TABLE users ADD COLUMN deactivated_at TIMESTAMPTZ NULL;
