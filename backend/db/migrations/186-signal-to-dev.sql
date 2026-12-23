-- #186: unified reports, migrated from bug_reports and support_tickets.
-- Additive migration: run on an existing database before deploying the matching code.
--   psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/186-signal-to-dev.sql
-- Old tables are left intact for rollback and dropped by 186-drop-legacy-reports.sql after verification.
BEGIN;

CREATE TABLE reports (
  id              UUID         PRIMARY KEY DEFAULT uuidv7(),
  reporter_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category        VARCHAR(32)  NOT NULL CHECK (category IN ('bug', 'account_login', 'security', 'content_not_loading', 'other')),
  title           TEXT         NULL,
  description     TEXT         NOT NULL,
  context         JSONB        NOT NULL DEFAULT '{}'::jsonb,
  status          VARCHAR(20)  NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_progress', 'resolved', 'closed')),
  priority        VARCHAR(16)  NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_id     UUID         NULL REFERENCES users(id) ON DELETE SET NULL,
  github_issue_url TEXT        NULL,
  duplicate_of_id UUID         NULL REFERENCES reports(id) ON DELETE SET NULL,
  merged_at       TIMESTAMPTZ  NULL,
  closed_reason   VARCHAR(20)  NULL CHECK (closed_reason IS NULL OR closed_reason IN ('resolved', 'abuse', 'duplicate', 'other')),
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  resolved_at     TIMESTAMPTZ  NULL,
  closed_at       TIMESTAMPTZ  NULL,
  origin          VARCHAR(24)  NOT NULL DEFAULT 'signal',
  CONSTRAINT reports_security_priority CHECK (category <> 'security' OR priority IN ('high', 'urgent')),
  CONSTRAINT reports_not_self_duplicate CHECK (duplicate_of_id IS NULL OR duplicate_of_id <> id)
);

CREATE INDEX idx_reports_reporter ON reports(reporter_id, updated_at DESC);
CREATE INDEX idx_reports_inbox ON reports(duplicate_of_id, status, priority, updated_at DESC);
CREATE INDEX idx_reports_assignee ON reports(assignee_id) WHERE assignee_id IS NOT NULL;

CREATE TRIGGER trg_reports_updated_at BEFORE UPDATE ON reports
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TABLE report_messages (
  id             UUID        PRIMARY KEY DEFAULT uuidv7(),
  report_id      UUID        NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  author_id      UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  author_side    VARCHAR(16) NOT NULL CHECK (author_side IN ('reporter', 'staff')),
  author_role    VARCHAR(20) NULL,
  body           TEXT        NOT NULL,
  copied_from_id UUID        NULL REFERENCES report_messages(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_report_messages_report ON report_messages(report_id, created_at ASC);

CREATE TABLE report_internal_notes (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  report_id  UUID        NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  author_id  UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  body       TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_report_internal_notes_report ON report_internal_notes(report_id, created_at ASC);

CREATE TABLE report_events (
  id          UUID        PRIMARY KEY DEFAULT uuidv7(),
  report_id   UUID        NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  type        VARCHAR(24) NOT NULL CHECK (type IN ('created', 'status_changed', 'merged')),
  actor_id    UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  from_status VARCHAR(20) NULL,
  to_status   VARCHAR(20) NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_report_events_report ON report_events(report_id, created_at ASC);

CREATE TABLE report_attachments (
  id            UUID        PRIMARY KEY DEFAULT uuidv7(),
  report_id     UUID        NULL REFERENCES reports(id) ON DELETE CASCADE,
  uploader_id   UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key   TEXT        NOT NULL,
  resource_type VARCHAR(20) NOT NULL DEFAULT 'image',
  mime_type     VARCHAR(100) NOT NULL,
  size_bytes    INTEGER     NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ NULL
);

CREATE INDEX idx_report_attachments_report ON report_attachments(report_id);
CREATE INDEX idx_report_attachments_drafts ON report_attachments(expires_at) WHERE report_id IS NULL;

-- Existing text columns are already encrypted in the same format.
INSERT INTO reports (id, reporter_id, category, title, description, context, status, priority, created_at, updated_at, resolved_at, origin)
SELECT
  br.id,
  br.reporter_id,
  'bug',
  br.title,
  br.description,
  CASE WHEN br.page IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('route', br.page) END,
  CASE br.status WHEN 'open' THEN 'received' ELSE br.status END,
  CASE br.severity
    WHEN 'low' THEN 'low'
    WHEN 'high' THEN 'high'
    WHEN 'critical' THEN 'urgent'
    ELSE 'normal'
  END,
  br.created_at,
  COALESCE(br.resolved_at, br.created_at),
  br.resolved_at,
  'bug_report'
FROM bug_reports br;

INSERT INTO report_events (report_id, type, to_status, created_at)
SELECT id, 'created', 'received', created_at FROM bug_reports;

INSERT INTO report_events (report_id, type, from_status, to_status, created_at)
SELECT id, 'status_changed', 'received',
       CASE status WHEN 'open' THEN 'received' ELSE status END,
       COALESCE(resolved_at, created_at)
FROM bug_reports
WHERE status <> 'open';

INSERT INTO reports (id, reporter_id, category, title, description, context, status, priority, created_at, updated_at, origin)
SELECT
  st.id,
  st.reporter_id,
  'other',
  st.title,
  st.description,
  CASE WHEN st.page IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('route', st.page) END,
  CASE st.status WHEN 'open' THEN 'received' ELSE st.status END,
  'normal',
  st.created_at,
  st.updated_at,
  'support_ticket'
FROM support_tickets st;

INSERT INTO report_events (report_id, type, to_status, created_at)
SELECT id, 'created', 'received', created_at FROM support_tickets;

INSERT INTO report_events (report_id, type, from_status, to_status, created_at)
SELECT id, 'status_changed', 'received',
       CASE status WHEN 'open' THEN 'received' ELSE status END,
       updated_at
FROM support_tickets
WHERE status <> 'open';

INSERT INTO report_messages (report_id, author_id, author_side, author_role, body, created_at)
SELECT
  str.ticket_id,
  str.user_id,
  'staff',
  u.role::text,
  str.response,
  str.created_at
FROM support_ticket_responses str
LEFT JOIN users u ON u.id = str.user_id;

COMMIT;
