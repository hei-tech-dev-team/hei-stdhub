-- #187: anonymous suggestions no longer carry their author's id, and the BDE posts as itself.
-- Run once on an existing database, with the direct URL, just before deploying the matching code:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/187-anonymous-suggestions.sql
-- Stops without changing anything if anonymous suggestions already exist: their author id must be
-- encrypted by the app first (services/crypto.js). Production had none on 2026-12-22.
BEGIN;
ALTER TABLE suggestions ALTER COLUMN student_id DROP NOT NULL;
ALTER TABLE suggestions ADD COLUMN anonymous_author TEXT NULL;
ALTER TABLE suggestions ADD CONSTRAINT suggestions_author_matches_anonymity CHECK (
  CASE WHEN anonyme THEN student_id IS NULL AND anonymous_author IS NOT NULL
       ELSE student_id IS NOT NULL AND anonymous_author IS NULL END);
ALTER TABLE posts ADD COLUMN as_bde BOOLEAN NOT NULL DEFAULT FALSE;
COMMIT;
