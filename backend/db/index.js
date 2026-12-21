const { Pool } = require("pg");

const url = require("url");

const POOL_MAX = parseInt(process.env.POOL_MAX || "10", 10);

// DATABASE_URL is validated at startup (services/config.js): no hardcoded
// user, database or host fallback.
const makePool = () => {
  const conn = process.env.DATABASE_URL || "";
  const parsed = new url.URL(conn);
  const params = {
    host: decodeURIComponent(parsed.searchParams.get("host") || parsed.hostname),
    port: Number(parsed.port || 5432),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ""),
    max: POOL_MAX,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
  // Neon: TLS with certificate verification (H-10, #144), SCRAM channel
  // binding when the URL asks for it. Local databases use no sslmode.
  const sslmode = parsed.searchParams.get("sslmode");
  if (sslmode && sslmode !== "disable") params.ssl = { rejectUnauthorized: true };
  if (parsed.searchParams.get("channel_binding") === "require") params.enableChannelBinding = true;
  return new Pool(params);
};

const pool = makePool();

pool.on("connect", () => {});
pool.on("error", (err) => {
  console.error("PG pool error:", err);
});

const ensureIndexes = async () => {
  try {
    // Server-side JWT revocation (see database/migration_token_version.sql) —
    // idempotent, so a deploy can never ship without the column the auth
    // middleware relies on.
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;`);
    await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS first_login BOOLEAN NOT NULL DEFAULT true;`);
    // Admin-created accounts must replace their one-time password (database/migration_must_change_password.sql).
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;`);
    // Shared rate-limit counters (services/rateLimit.js, database/migration_rate_limits.sql).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        key      VARCHAR(255) PRIMARY KEY,
        hits     INTEGER      NOT NULL,
        reset_at TIMESTAMPTZ  NOT NULL
      );
    `);
    // Audit trail for privileged admin/developer actions (see
    // database/migration_admin_audit_log.sql) — idempotent, so a deploy can
    // never ship without it.
    await pool.query(`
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
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at ON admin_audit_log (created_at DESC);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_target ON admin_audit_log (target_id);`);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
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
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS custom_ues (
        id         SERIAL       PRIMARY KEY,
        ue         VARCHAR(30)  NOT NULL UNIQUE,
        created_by INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP    NOT NULL DEFAULT NOW()
      );
    `);
    // Everyone is part of the tribe: course units carry no year (#177,
    // database/migration_remove_ue_level.sql).
    await pool.query(`ALTER TABLE custom_ues DROP COLUMN IF EXISTS level`);

    await pool.query(`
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
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS support_ticket_responses (
        id         SERIAL       PRIMARY KEY,
        ticket_id  INTEGER      NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        user_id    INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        response   TEXT         NOT NULL,
        created_at TIMESTAMP    NOT NULL DEFAULT NOW()
      );
    `);

    await pool.query(`
      CREATE OR REPLACE TRIGGER trg_support_tickets_updated_at
        BEFORE UPDATE ON support_tickets
        FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
    `);
  } catch (err) {
    console.error("Failed to ensure tables:", err.message);
  }

  try {
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_global_chat_read_user ON global_chat_read(user_id);
      CREATE INDEX IF NOT EXISTS idx_invitations_code ON invitations(code);
      CREATE INDEX IF NOT EXISTS idx_invitations_expires ON invitations(expires_at) WHERE use_count < max_uses;
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint ON push_subscriptions(endpoint);
      CREATE INDEX IF NOT EXISTS idx_messages_receiver_seen ON messages(receiver_id, seen) WHERE is_global = FALSE;
      CREATE INDEX IF NOT EXISTS idx_messages_sender_receiver ON messages(sender_id, receiver_id) WHERE is_global = FALSE;
      CREATE INDEX IF NOT EXISTS idx_messages_global_created ON messages(created_at DESC) WHERE is_global = TRUE;
      CREATE INDEX IF NOT EXISTS idx_messages_is_global ON messages(is_global);
      CREATE INDEX IF NOT EXISTS idx_users_pseudo ON users USING gin(pseudo gin_trgm_ops);
      CREATE INDEX IF NOT EXISTS idx_users_ref ON users(ref);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id) WHERE used_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_security_questions_user ON user_security_questions(user_id);
      CREATE INDEX IF NOT EXISTS idx_pings_status ON pings(status);
      CREATE INDEX IF NOT EXISTS idx_pings_receiver ON pings(receiver_id) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS idx_messages_global_id ON messages(id DESC) WHERE is_global = TRUE;
      CREATE INDEX IF NOT EXISTS idx_messages_private_pair ON messages(sender_id, receiver_id, id DESC) WHERE is_global = FALSE;
      CREATE INDEX IF NOT EXISTS idx_push_notifications_user_unread ON push_notifications(user_id, is_read) WHERE is_read = FALSE;
      CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id) WHERE revoked_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_revoked ON sessions(revoked_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_previous_hash ON sessions(previous_refresh_token_hash);
      ALTER TABLE supports DROP CONSTRAINT IF EXISTS chk_support_ue;
    `);
  } catch (err) {
    console.error("Failed to ensure indexes:", err.message);
  }

  try {
    // Processed suggestions are archived, never deleted (database/migration_suggestions_archive.sql).
    await pool.query(`ALTER TABLE suggestions ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP NULL`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_suggestions_statut ON suggestions(statut)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_suggestions_student ON suggestions(student_id)`);
  } catch (err) {
    console.error("Failed to ensure suggestions indexes:", err.message);
  }
};
ensureIndexes();

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
