-- #182: two pseudos that differ only by case are the same one, as they are at login. Additive:
-- run once on an existing database, before deploying the matching code. It fails and changes
-- nothing if such a pair already exists:
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/182-unique-pseudo.sql
CREATE UNIQUE INDEX idx_users_pseudo_lower ON users (lower(pseudo));
