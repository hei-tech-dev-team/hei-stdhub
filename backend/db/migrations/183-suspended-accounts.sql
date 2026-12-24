-- #183: an admin can suspend an account without deleting it. Safe for the code already
-- deployed, which ignores the column. Run once on an existing database, before deploying:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/183-suspended-accounts.sql
ALTER TABLE users ADD COLUMN suspended_at TIMESTAMPTZ NULL;
