const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { neonUsage } = require("../services/neonQuotaJob");
const storage = require("../services/storage");
const { version } = require("../package.json");

const router = express.Router();

/** One outage must not hide the rest. `state`: "ok", "off" (not configured) or "error". */
const probe = async (name, read) => {
  const start = performance.now();
  try {
    const data = await read();
    return data ? { state: "ok", ms: Math.round(performance.now() - start), ...data } : { state: "off" };
  } catch (err) {
    console.error(`GET /dev/status (${name}):`, err.message);
    return { state: "error" };
  }
};

const readDatabase = async () => {
  await db.query("SELECT 1");
  return {};
};

const readActivity = async () => {
  const { rows } = await db.query(
    `SELECT pg_database_size(current_database())::float8 AS database_bytes,
            (SELECT COUNT(*)::int FROM users WHERE deleted_at IS NULL) AS members,
            (SELECT COUNT(DISTINCT user_id)::int FROM sessions WHERE last_used_at > NOW() - INTERVAL '1 day') AS active_day,
            (SELECT COUNT(DISTINCT user_id)::int FROM sessions WHERE last_used_at > NOW() - INTERVAL '7 days') AS active_week,
            (SELECT COUNT(*)::int FROM reports WHERE status IN ('received', 'in_progress') AND duplicate_of_id IS NULL) AS open_reports`,
  );
  return rows[0];
};

router.get("/", auth, requirePermission("system:read", "system"), async (_req, res) => {
  const [database, activity, neon, cloudinary] = await Promise.all([
    probe("database", readDatabase),
    probe("activity", readActivity),
    probe("neon", neonUsage),
    probe("cloudinary", storage.usage),
  ]);
  res.set("Cache-Control", "private, no-store").json({
    api: {
      version,
      commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null, // set by Render
      uptime_seconds: Math.round(process.uptime()),
      memory_mb: Math.round(process.memoryUsage.rss() / 1024 / 1024),
    },
    database,
    activity,
    neon,
    cloudinary,
  });
});

module.exports = router;
