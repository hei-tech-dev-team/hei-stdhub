-- #131: the audit log can only grow. An actor keeps their id in it even once their account
-- is deleted, so actor_id is no longer a foreign key (ON DELETE SET NULL is an update).
-- Safe for the code already deployed, which only inserts. Run once on an existing database:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/131-append-only-audit.sql
BEGIN;
ALTER TABLE admin_audit_log DROP CONSTRAINT admin_audit_log_actor_id_fkey;

CREATE FUNCTION fn_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_admin_audit_log_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION fn_append_only();
COMMIT;
