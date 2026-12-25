const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = rateLimit;
const db = require("../db");
const { logAdminAction } = require("./auditLog");
const { lookup } = require("./crypto");

/**
 * express-rate-limit store backed by Postgres (#136): counters survive
 * restarts and are shared by every API instance. One row per key and window.
 */
class PgStore {
  constructor(prefix) {
    this.prefix = `${prefix}:`;
    this.localKeys = false;
  }

  // Keys carry IPs, emails and account ids: only their keyed digest is stored.
  key(key) {
    return lookup(this.prefix + key);
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  async increment(key) {
    const { rows } = await db.query(
      `INSERT INTO rate_limits (key, hits, reset_at)
       VALUES ($1, 1, NOW() + $2 * INTERVAL '1 millisecond')
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN rate_limits.reset_at <= NOW() THEN 1 ELSE rate_limits.hits + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
       RETURNING hits, reset_at`,
      [this.key(key), this.windowMs],
    );
    return { totalHits: rows[0].hits, resetTime: rows[0].reset_at };
  }

  async decrement(key) {
    await db.query("UPDATE rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = $1", [this.key(key)]);
  }

  async resetKey(key) {
    await db.query("DELETE FROM rate_limits WHERE key = $1", [this.key(key)]);
  }
}

/** Every limiter of the API: same defaults, one shared Postgres store per name. */
function limiter({ name, ...options }) {
  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Trop de tentatives, merci de réessayer plus tard." },
    // A database outage already breaks the request; do not turn it into a 500 here.
    passOnStoreError: true,
    store: new PgStore(name),
    // Behind the Vercel auth proxy req.ip is Vercel's; clientIp holds the real one.
    keyGenerator: (req) => ipKeyGenerator(req.clientIp || req.ip),
    // Once per window: a flood of refused requests must not fill the audit log (#185).
    handler: async (req, res, next, { limit, statusCode, message }) => {
      if (req.rateLimit.used === limit + 1) await logAdminAction(req, "rate_limit.hit", null, { limit: name });
      res.status(statusCode).json(message);
    },
    ...options,
  });
}

/** Key for limiters placed after `auth`: one budget per account, whatever the IP. */
const byUser = (req) => `user:${req.user.id}`;

/**
 * Adds `amount` to a budget of `max` per window (upload bytes, #138). Returns false, and counts
 * nothing, when it does not fit. One statement, so parallel requests cannot overshoot.
 */
async function consumeBudget(key, amount, max, windowMs) {
  const { rowCount } = await db.query(
    `INSERT INTO rate_limits (key, hits, reset_at)
     SELECT $1, $2::int, NOW() + $4 * INTERVAL '1 millisecond' WHERE $2::int <= $3::int
     ON CONFLICT (key) DO UPDATE SET
       hits = CASE WHEN rate_limits.reset_at <= NOW() THEN EXCLUDED.hits ELSE rate_limits.hits + EXCLUDED.hits END,
       reset_at = CASE WHEN rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     WHERE rate_limits.reset_at <= NOW() OR rate_limits.hits + EXCLUDED.hits <= $3::int`,
    [lookup(key), amount, max, windowMs],
  );
  return rowCount === 1;
}

async function purgeExpiredRateLimits() {
  await db.query("DELETE FROM rate_limits WHERE reset_at < NOW()");
}

module.exports = { limiter, byUser, consumeBudget, PgStore, purgeExpiredRateLimits };
