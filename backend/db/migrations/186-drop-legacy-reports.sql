-- #186: drop the legacy report tables after the new code has been verified.
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/186-drop-legacy-reports.sql
BEGIN;
DROP TABLE support_ticket_responses;
DROP TABLE support_tickets;
DROP TABLE bug_reports;
COMMIT;
