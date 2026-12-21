DROP TABLE IF EXISTS sessions CASCADE;
DROP TABLE IF EXISTS messages    CASCADE;
DROP TABLE IF EXISTS message_reactions CASCADE;
DROP TABLE IF EXISTS submissions CASCADE;
DROP TABLE IF EXISTS supports    CASCADE;
DROP TABLE IF EXISTS post_reactions   CASCADE;
DROP TABLE IF EXISTS post_attachments CASCADE;
DROP TABLE IF EXISTS posts       CASCADE;
DROP TABLE IF EXISTS password_reset_tokens CASCADE;
DROP TABLE IF EXISTS invitations CASCADE;
DROP TABLE IF EXISTS suggestions CASCADE;
DROP TABLE IF EXISTS users       CASCADE;

DROP TYPE IF EXISTS user_role   CASCADE;
DROP TYPE IF EXISTS post_type   CASCADE;
DROP TYPE IF EXISTS attachment_kind CASCADE;
DROP TYPE IF EXISTS reaction_kind   CASCADE;

CREATE TYPE user_role   AS ENUM ('student', 'teacher', 'admin', 'bde', 'developer');
CREATE TYPE post_type   AS ENUM ('post', 'announcement');
CREATE TYPE attachment_kind AS ENUM ('image', 'file');
CREATE TYPE reaction_kind   AS ENUM ('like', 'haha', 'dislike', 'sad');

CREATE TABLE users (
  id         SERIAL       PRIMARY KEY,
  ref        VARCHAR(20)  NOT NULL UNIQUE,
  nom        VARCHAR(100) NOT NULL,
  prenom     VARCHAR(100) NOT NULL,
  email      VARCHAR(150) NOT NULL UNIQUE,
  pseudo     VARCHAR(100) NOT NULL UNIQUE,
  password   VARCHAR(255) NOT NULL,
  role       user_role    NOT NULL,
  avatar     VARCHAR      NULL,
  ues        TEXT[]       DEFAULT '{}',
  first_login BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP    NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_ref_format CHECK (
    (role IN ('student', 'bde') AND ref ~ '^STD[0-9]{5,}$')
    OR (role = 'teacher'   AND ref ~ '^PROF[0-9]{3,}$')
    OR (role = 'admin'     AND ref ~ '^ADMIN[0-9]{3,}$')
    OR (role = 'developer' AND ref ~ '^DEV[0-9]{3,}$')
  ),
  CONSTRAINT chk_student_email CHECK (
    (role = 'student' AND email ~ '^hei\.[a-zA-Z0-9._%+-]+(\.\d+)?@gmail\.com$')
    OR role IN ('teacher','admin','bde','developer')
  )
);

CREATE TABLE sessions (
  id                          UUID         PRIMARY KEY,
  user_id                     INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash          CHAR(64)     NOT NULL UNIQUE,
  previous_refresh_token_hash CHAR(64)     NULL,
  previous_valid_until        TIMESTAMPTZ  NULL,
  csrf_token_hash             CHAR(64)     NOT NULL,
  token_version               INTEGER      NOT NULL,
  user_agent                  VARCHAR(512) NULL,
  ip                          VARCHAR(64)  NULL,
  created_at                  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_used_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  expires_at                  TIMESTAMPTZ  NOT NULL,
  revoked_at                  TIMESTAMPTZ  NULL,
  revoked_reason              VARCHAR(32)  NULL
);

CREATE INDEX idx_sessions_user_active ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE INDEX idx_sessions_revoked ON sessions(revoked_at);
CREATE INDEX idx_sessions_previous_hash ON sessions(previous_refresh_token_hash);

CREATE TABLE password_reset_tokens (
  id         SERIAL       PRIMARY KEY,
  user_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64)  NOT NULL UNIQUE,
  expires_at TIMESTAMP    NOT NULL,
  used_at    TIMESTAMP    NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- Feed posts (database/migration_posts.sql). Course material lives in supports.
CREATE TABLE posts (
  id          SERIAL      PRIMARY KEY,
  author_id   INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  type        post_type   NOT NULL,
  title       VARCHAR(150),
  content     TEXT        NOT NULL,
  is_pinned   BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ,
  CONSTRAINT posts_announcement_requires_title
    CHECK (type = 'post' OR title IS NOT NULL)
);

CREATE TABLE post_attachments (
  id            SERIAL PRIMARY KEY,
  post_id       INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  kind          attachment_kind NOT NULL,
  url           TEXT NOT NULL,
  file_name     TEXT,
  mime_type     VARCHAR(150),
  storage_key   TEXT NOT NULL,
  resource_type VARCHAR(20),
  size_bytes    INTEGER
);

CREATE TABLE post_reactions (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  kind        reaction_kind NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE supports (
  id         SERIAL       PRIMARY KEY,
  ue         VARCHAR(30)  NOT NULL,
  label      VARCHAR(255) NOT NULL,
  url        VARCHAR(500) NOT NULL,
  author_id  INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_support_ue CHECK (ue IN (
    'WEB1','WEB2','WEB3',
    'PROG1','PROG2-POO','PROG2-API','PROG3','PROG4','PROG5',
    'SYS1','SYS2','SYS3',
    'DONNEES1','DONNEES2',
    'THEORIE1-P1','THEORIE1-P2',
    'MGT2','IA1','MOB1','SECU1','SECU2'
  )),
  CONSTRAINT chk_support_url CHECK (url ~ '^https?://')
);

CREATE TABLE messages (
  id          SERIAL    PRIMARY KEY,
  sender_id   INTEGER   NULL REFERENCES users(id) ON DELETE SET NULL,
  receiver_id INTEGER   NULL REFERENCES users(id) ON DELETE SET NULL,
  content     TEXT      NOT NULL CHECK (content <> ''),
  is_global   BOOLEAN   NOT NULL DEFAULT FALSE,
  seen        BOOLEAN   NOT NULL DEFAULT FALSE,
  seen_at     TIMESTAMP NULL,
  reply_to_id INTEGER   NULL REFERENCES messages(id) ON DELETE SET NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_message_receiver CHECK (
    (is_global = TRUE  AND receiver_id IS NULL)
    OR (is_global = FALSE AND receiver_id IS NOT NULL)
  ),
  CONSTRAINT chk_no_self_message CHECK (
    sender_id IS NULL OR sender_id <> receiver_id
  )
);

CREATE INDEX idx_posts_feed    ON posts(created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_posts_pinned  ON posts(created_at DESC, id DESC) WHERE is_pinned AND deleted_at IS NULL;
CREATE INDEX idx_post_attachments_post    ON post_attachments(post_id);
CREATE INDEX idx_post_reactions_post_kind ON post_reactions(post_id, kind);
CREATE INDEX idx_supports_ue   ON supports(ue);
CREATE INDEX idx_msg_global    ON messages(is_global);
CREATE INDEX idx_msg_sender    ON messages(sender_id);
CREATE INDEX idx_msg_receiver  ON messages(receiver_id);
CREATE INDEX idx_msg_created   ON messages(created_at ASC);
CREATE INDEX idx_password_reset_token_hash
  ON password_reset_tokens(token_hash);
CREATE INDEX idx_password_reset_user_active
  ON password_reset_tokens(user_id, expires_at)
  WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS invitations (
  id         SERIAL PRIMARY KEY,
  code       VARCHAR(20) UNIQUE NOT NULL,
  role       VARCHAR(20) NOT NULL,
  used       BOOLEAN DEFAULT FALSE,
  used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  max_uses   INTEGER DEFAULT 1,
  use_count  INTEGER DEFAULT 0,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suggestions (
  id            SERIAL PRIMARY KEY,
  student_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  titre         VARCHAR(255) NOT NULL,
  contenu       TEXT NOT NULL,
  anonyme       BOOLEAN NOT NULL DEFAULT FALSE,
  statut        VARCHAR(20) NOT NULL DEFAULT 'recu',
  justification TEXT NULL,
  archived_at   TIMESTAMP NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS message_reactions (
  id         SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      VARCHAR(10) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id)
);

CREATE INDEX idx_msg_reply_to ON messages(reply_to_id);
CREATE INDEX idx_reactions_message ON message_reactions(message_id);
CREATE INDEX idx_reactions_user ON message_reactions(user_id);

-- Indexes for scale (500+ users)
CREATE INDEX IF NOT EXISTS idx_users_ues_gin ON users USING GIN (ues);
CREATE INDEX IF NOT EXISTS idx_messages_global_created ON messages(is_global, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_sender_receiver ON messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver_sender ON messages(receiver_id, sender_id);
CREATE INDEX IF NOT EXISTS idx_invitations_expires ON invitations(expires_at);
CREATE INDEX IF NOT EXISTS idx_invitations_use_count ON invitations(use_count);
CREATE INDEX IF NOT EXISTS idx_suggestions_statut ON suggestions(statut);
CREATE INDEX IF NOT EXISTS idx_suggestions_student ON suggestions(student_id);

CREATE TABLE IF NOT EXISTS pings (
  id           SERIAL       PRIMARY KEY,
  sender_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id  INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       VARCHAR(20)  NOT NULL DEFAULT 'pending',
  created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMP    NULL,
  UNIQUE (sender_id, receiver_id)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         SERIAL       PRIMARY KEY,
  user_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT         NOT NULL,
  auth_key   TEXT         NOT NULL,
  p256dh_key TEXT         NOT NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_endpoint ON push_subscriptions(endpoint);

CREATE TABLE IF NOT EXISTS bug_reports (
  id          SERIAL       PRIMARY KEY,
  reporter_id INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(255) NOT NULL,
  description TEXT         NOT NULL,
  page        VARCHAR(255) NULL,
  severity    VARCHAR(20)  NOT NULL DEFAULT 'medium',
  status      VARCHAR(20)  NOT NULL DEFAULT 'open',
  created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMP    NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id          SERIAL       PRIMARY KEY,
  reporter_id INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(255) NOT NULL,
  description TEXT         NOT NULL,
  page        VARCHAR(255) NULL,
  status      VARCHAR(20)  NOT NULL DEFAULT 'open',
  created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_ticket_responses (
  id         SERIAL       PRIMARY KEY,
  ticket_id  INTEGER      NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  user_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  response   TEXT         NOT NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id         SERIAL       PRIMARY KEY,
  actor_id   INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(20)  NULL,
  action     VARCHAR(64)  NOT NULL,
  target_id  INTEGER      NULL,
  details    JSONB        NOT NULL DEFAULT '{}'::jsonb,
  ip         VARCHAR(64)  NULL,
  created_at TIMESTAMP    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at ON admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_target ON admin_audit_log (target_id);

CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TRIGGER trg_posts_updated_at
  BEFORE UPDATE ON posts
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- Shared rate-limit counters (services/rateLimit.js)
CREATE TABLE IF NOT EXISTS rate_limits (
  key      VARCHAR(255) PRIMARY KEY,
  hits     INTEGER      NOT NULL,
  reset_at TIMESTAMPTZ  NOT NULL
);
