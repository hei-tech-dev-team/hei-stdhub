-- #183: account deletion with a 30-day delay. The row stays, emptied, so that the messages and
-- posts of others keep their context. Safe for the code already deployed. Run once on an
-- existing database, before deploying:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/183-account-deletion.sql
BEGIN;
ALTER TABLE users ADD COLUMN deletion_at TIMESTAMPTZ NULL;
ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ NULL;
ALTER TABLE users DROP CONSTRAINT chk_ref_format;
ALTER TABLE users ADD CONSTRAINT chk_ref_format CHECK (
  CASE WHEN deleted_at IS NOT NULL THEN ref ~ '^SUPPR[0-9a-f]{12}$'
  ELSE (role IN ('student', 'bde') AND ref ~ '^STD[0-9]{5,}$')
    OR (role = 'teacher'   AND ref ~ '^PROF[0-9]{3,}$')
    OR (role = 'admin'     AND ref ~ '^ADMIN[0-9]{3,}$')
    OR (role = 'developer' AND ref ~ '^DEV[0-9]{3,}$')
  END
);
CREATE INDEX idx_users_deletion ON users(deletion_at) WHERE deletion_at IS NOT NULL;
COMMIT;
