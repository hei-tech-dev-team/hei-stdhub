-- HEI STDhub — complete schema, the only source of truth (#146).
-- Fresh, EMPTY database only: every object is dropped first.
-- Requires PostgreSQL 18+ (uuidv7(): time-ordered ids keep "id < cursor" pagination).
--
-- Personal data never sits in clear (services/crypto.js):
--   * encrypted (AES-256-GCM, readable by the API): users.email/nom/prenom,
--     sessions.ip/user_agent, messages.content, suggestions.titre/contenu/justification,
--     report descriptions/messages/notes, push subscriptions and
--     notifications, admin_audit_log.details/ip;
--   * one-way (bcrypt or keyed HMAC, only ever compared): users.password,
--     sessions.refresh_token/previous_refresh_token/csrf_token,
--     password_reset_tokens.token, invitations.code, *_lookup columns.
-- Column names never say which: `password`, `token`, `email`.

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE user_role       AS ENUM ('student', 'teacher', 'admin', 'bde', 'developer');
CREATE TYPE post_type       AS ENUM ('post', 'announcement');
CREATE TYPE attachment_kind AS ENUM ('image', 'file');
CREATE TYPE reaction_kind   AS ENUM ('like', 'haha', 'dislike', 'sad');

CREATE FUNCTION fn_set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ─── Accounts ────────────────────────────────────────────────────────────────

CREATE TABLE users (
  id                   UUID         PRIMARY KEY DEFAULT uuidv7(),
  ref                  VARCHAR(20)  NOT NULL UNIQUE,
  nom                  TEXT         NOT NULL,
  prenom               TEXT         NOT NULL,
  email                TEXT         NOT NULL,
  email_lookup         CHAR(64)     NOT NULL UNIQUE,
  pseudo               VARCHAR(100) NOT NULL UNIQUE,
  password             VARCHAR(255) NOT NULL,
  role                 user_role    NOT NULL,
  avatar               TEXT         NULL,
  ues                  TEXT[]       NOT NULL DEFAULT '{}',
  first_login          BOOLEAN      NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN      NOT NULL DEFAULT FALSE,
  token_version        INTEGER      NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  suspended_at         TIMESTAMPTZ  NULL, -- set: cannot log in (#183)
  deactivated_at       TIMESTAMPTZ  NULL, -- set by the member: hidden until they log in again (#183)
  deletion_at          TIMESTAMPTZ  NULL, -- asked by the member: erased after this date (#183)
  deleted_at           TIMESTAMPTZ  NULL, -- erased: the row only keeps messages and posts readable
  CONSTRAINT chk_ref_format CHECK (
    CASE WHEN deleted_at IS NOT NULL THEN ref ~ '^SUPPR[0-9a-f]{12}$'
    ELSE (role IN ('student', 'bde') AND ref ~ '^STD[0-9]{5,}$')
      OR (role = 'teacher'   AND ref ~ '^PROF[0-9]{3,}$')
      OR (role = 'admin'     AND ref ~ '^ADMIN[0-9]{3,}$')
      OR (role = 'developer' AND ref ~ '^DEV[0-9]{3,}$')
    END
  )
);

CREATE INDEX idx_users_deletion ON users(deletion_at) WHERE deletion_at IS NOT NULL;
CREATE INDEX idx_users_ues_gin ON users USING GIN (ues);
-- Login ignores case, so "alice" and "Alice" cannot be two members (#182).
CREATE UNIQUE INDEX idx_users_pseudo_lower ON users (lower(pseudo));
CREATE INDEX idx_users_pseudo_trgm ON users USING GIN (pseudo gin_trgm_ops);
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TABLE sessions (
  id                     UUID         PRIMARY KEY,
  user_id                UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token          CHAR(64)     NOT NULL UNIQUE,
  previous_refresh_token CHAR(64)     NULL,
  previous_valid_until   TIMESTAMPTZ  NULL,
  csrf_token             CHAR(64)     NOT NULL,
  token_version          INTEGER      NOT NULL,
  user_agent             TEXT         NULL,
  ip                     TEXT         NULL,
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_used_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  expires_at             TIMESTAMPTZ  NOT NULL,
  revoked_at             TIMESTAMPTZ  NULL,
  revoked_reason         VARCHAR(32)  NULL,
  two_factor_at          TIMESTAMPTZ  NULL
);

CREATE INDEX idx_sessions_user_active ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE INDEX idx_sessions_revoked ON sessions(revoked_at);
CREATE INDEX idx_sessions_previous_token ON sessions(previous_refresh_token);

CREATE TABLE password_reset_tokens (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      CHAR(64)    NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_password_reset_user_active ON password_reset_tokens(user_id, expires_at)
  WHERE used_at IS NULL;

-- Second factor (#181): a row means it is on. last_step stops a code from being used twice.
CREATE TABLE user_two_factor (
  user_id    UUID        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret     TEXT        NOT NULL,
  last_step  BIGINT      NOT NULL,
  enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE recovery_codes (
  id      UUID        PRIMARY KEY DEFAULT uuidv7(),
  user_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code    CHAR(64)    NOT NULL,
  used_at TIMESTAMPTZ NULL,
  UNIQUE (user_id, code)
);

CREATE TABLE invitations (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  code       CHAR(64)    NOT NULL UNIQUE,
  role       VARCHAR(20) NOT NULL CHECK (role IN ('student', 'teacher')),
  used       BOOLEAN     NOT NULL DEFAULT FALSE,
  used_by    UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  created_by UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  max_uses   INTEGER     NOT NULL DEFAULT 1,
  use_count  INTEGER     NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_invitations_expires ON invitations(expires_at) WHERE use_count < max_uses;

-- ─── Feed and course material ────────────────────────────────────────────────
-- Posts and supports are published to the whole tribe: stored in clear,
-- searchable.

CREATE TABLE posts (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  author_id  UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  type       post_type   NOT NULL,
  title      VARCHAR(150),
  content    TEXT        NOT NULL,
  is_pinned  BOOLEAN     NOT NULL DEFAULT FALSE,
  as_bde     BOOLEAN     NOT NULL DEFAULT FALSE, -- signed "BDE", no personal account (author_id NULL)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  CONSTRAINT posts_announcement_requires_title CHECK (type = 'post' OR title IS NOT NULL)
);

CREATE INDEX idx_posts_feed   ON posts(created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_posts_pinned ON posts(created_at DESC, id DESC) WHERE is_pinned AND deleted_at IS NULL;
CREATE TRIGGER trg_posts_updated_at BEFORE UPDATE ON posts
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TABLE post_attachments (
  id            UUID            PRIMARY KEY DEFAULT uuidv7(),
  post_id       UUID            NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  kind          attachment_kind NOT NULL,
  url           TEXT            NOT NULL,
  file_name     TEXT,
  mime_type     VARCHAR(150),
  storage_key   TEXT            NOT NULL,
  resource_type VARCHAR(20),
  size_bytes    INTEGER
);

CREATE INDEX idx_post_attachments_post ON post_attachments(post_id);

CREATE TABLE post_reactions (
  user_id    UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    UUID          NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  kind       reaction_kind NOT NULL,
  created_at TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX idx_post_reactions_post_kind ON post_reactions(post_id, kind);

CREATE TABLE custom_ues (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  ue         VARCHAR(30) NOT NULL UNIQUE,
  created_by UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE supports (
  id         UUID         PRIMARY KEY DEFAULT uuidv7(),
  ue         VARCHAR(30)  NOT NULL,
  label      VARCHAR(255) NOT NULL,
  url        VARCHAR(500) NOT NULL CHECK (url ~ '^https?://'),
  author_id  UUID         NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_supports_ue ON supports(ue);

-- ─── Messaging ───────────────────────────────────────────────────────────────

CREATE TABLE messages (
  id          UUID        PRIMARY KEY DEFAULT uuidv7(),
  sender_id   UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  receiver_id UUID        NULL REFERENCES users(id) ON DELETE SET NULL,
  content     TEXT        NOT NULL,
  is_global   BOOLEAN     NOT NULL DEFAULT FALSE,
  seen        BOOLEAN     NOT NULL DEFAULT FALSE,
  seen_at     TIMESTAMPTZ NULL,
  reply_to_id UUID        NULL REFERENCES messages(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_message_receiver CHECK (
    (is_global = TRUE  AND receiver_id IS NULL)
    OR (is_global = FALSE AND receiver_id IS NOT NULL)
  ),
  CONSTRAINT chk_no_self_message CHECK (sender_id IS NULL OR sender_id <> receiver_id)
);

CREATE INDEX idx_messages_global_id     ON messages(id DESC) WHERE is_global = TRUE;
CREATE INDEX idx_messages_private_pair  ON messages(sender_id, receiver_id, id DESC) WHERE is_global = FALSE;
CREATE INDEX idx_messages_receiver_seen ON messages(receiver_id, seen) WHERE is_global = FALSE;
CREATE INDEX idx_messages_reply_to      ON messages(reply_to_id);
CREATE INDEX idx_messages_created       ON messages(created_at);

CREATE TABLE message_reactions (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  message_id UUID        NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      VARCHAR(10) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id)
);

CREATE INDEX idx_message_reactions_user ON message_reactions(user_id);

-- Last global message each user has read (ids are time-ordered).
CREATE TABLE global_chat_read (
  user_id          UUID        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_read_msg_id UUID        NULL,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_favorites (
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, contact_id)
);

-- Neither side can send the other a private message or a ping (services/blocks.js).
CREATE TABLE user_blocks (
  blocker_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE pings (
  id           UUID        PRIMARY KEY DEFAULT uuidv7(),
  sender_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ NULL,
  UNIQUE (sender_id, receiver_id)
);

CREATE INDEX idx_pings_receiver_pending ON pings(receiver_id) WHERE status = 'pending';

-- ─── BDE suggestions ─────────────────────────────────────────────────────────

CREATE TABLE suggestions (
  id            UUID        PRIMARY KEY DEFAULT uuidv7(),
  student_id    UUID        NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Author id of an anonymous suggestion, encrypted: only POST /:id/author reads it (dev, audited).
  anonymous_author TEXT     NULL,
  titre         TEXT        NOT NULL,
  contenu       TEXT        NOT NULL,
  anonyme       BOOLEAN     NOT NULL DEFAULT FALSE,
  statut        VARCHAR(20) NOT NULL DEFAULT 'recu',
  justification TEXT        NULL,
  archived_at   TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT suggestions_author_matches_anonymity CHECK (
    CASE WHEN anonyme THEN student_id IS NULL AND anonymous_author IS NOT NULL
         ELSE student_id IS NOT NULL AND anonymous_author IS NULL END)
);

CREATE INDEX idx_suggestions_statut  ON suggestions(statut);
CREATE INDEX idx_suggestions_student ON suggestions(student_id);
CREATE TRIGGER trg_suggestions_updated_at BEFORE UPDATE ON suggestions
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- ─── Notifications ───────────────────────────────────────────────────────────

CREATE TABLE push_subscriptions (
  id              UUID        PRIMARY KEY DEFAULT uuidv7(),
  user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint        TEXT        NOT NULL,
  endpoint_lookup CHAR(64)    NOT NULL,
  auth_key        TEXT        NOT NULL,
  p256dh_key      TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, endpoint_lookup)
);

CREATE INDEX idx_push_subscriptions_endpoint ON push_subscriptions(endpoint_lookup);

CREATE TABLE push_notifications (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       VARCHAR(50) NOT NULL,
  title      TEXT        NOT NULL,
  body       TEXT        NULL,
  data       TEXT        NULL,
  is_read    BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_push_notifications_user_unread ON push_notifications(user_id) WHERE is_read = FALSE;
CREATE INDEX idx_push_notifications_created ON push_notifications(created_at);

-- ─── Reports (signalements) ──────────────────────────────────────────────────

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

-- Reporter-visible timeline only. Internal actions live in admin_audit_log.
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

-- Reports about content or members, for the admins (routes/moderation.js). A row is an open report:
-- closing it deletes the row, the audit log keeps the history. reason and content are encrypted.
CREATE TABLE content_reports (
  id          UUID        PRIMARY KEY DEFAULT uuidv7(),
  reporter_id UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('post', 'message', 'user')),
  target_id   UUID        NOT NULL,
  author_id   UUID        NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT        NOT NULL,
  content     TEXT        NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, target_id, reporter_id)
);
CREATE INDEX idx_content_reports_reporter ON content_reports(reporter_id);
CREATE INDEX idx_content_reports_author ON content_reports(author_id);

-- ─── Operations ──────────────────────────────────────────────────────────────

-- Privileged actions and failed logins; details and ip are encrypted. Rows can only be added
-- (#131), so actor_id is not a foreign key: it outlives the account.
CREATE TABLE admin_audit_log (
  id         UUID        PRIMARY KEY DEFAULT uuidv7(),
  actor_id   UUID        NULL,
  actor_role VARCHAR(20) NULL,
  action     VARCHAR(64) NOT NULL,
  target_id  UUID        NULL,
  details    TEXT        NULL,
  ip         TEXT        NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_admin_audit_log_created_at ON admin_audit_log(created_at DESC);
CREATE INDEX idx_admin_audit_log_target ON admin_audit_log(target_id);

CREATE FUNCTION fn_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_admin_audit_log_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION fn_append_only();

-- Messages shown to everyone; a row means the notice is on (services/siteNotices.js).
CREATE TABLE site_notices (
  name       VARCHAR(20) PRIMARY KEY CHECK (name IN ('announcement', 'maintenance')),
  message    TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Shared rate-limit counters (services/rateLimit.js).
CREATE TABLE rate_limits (
  key      VARCHAR(255) PRIMARY KEY,
  hits     INTEGER      NOT NULL,
  reset_at TIMESTAMPTZ  NOT NULL
);
