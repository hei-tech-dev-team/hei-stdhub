const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, z, str, uuid, count } = require("../middleware/validate");
const { isUuid } = require("../services/ids");
const { decrypt } = require("../services/crypto");
const { logAdminAction } = require("../services/auditLog");

const router = express.Router();
const guard = [auth, requirePermission("audit:read", "audit")];
const EXPORT_MAX = 10000;

const date = z.iso.datetime({ error: "Date invalide." }).optional();
const filters = {
  // "auth" also matches "auth.login.failed".
  action: str(64).regex(/^[a-z0-9_.]*$/, "Action invalide.").optional(),
  // A member's reference, or any id (a report or a post can be a target too).
  actor: str(40).trim().optional(),
  target: str(40).trim().optional(),
  from: date,
  to: date,
};

// One unreadable value must not hide the rest of the log.
const open = (value) => {
  try {
    return decrypt(value);
  } catch {
    return null;
  }
};

/** Newest first. Ids are time-ordered (uuidv7), so `before` is a stable cursor. */
async function readLog({ action, actor, target, from, to, before }, limit) {
  const params = [];
  const where = [];
  const add = (clause, value) => {
    params.push(value);
    where.push(clause.replaceAll("?", `$${params.length}`));
  };
  const addMember = (column, value) =>
    isUuid(value) ? add(`l.${column} = ?`, value) : add(`l.${column} = (SELECT id FROM users WHERE ref = ?)`, value.toUpperCase());
  if (action) add("(l.action = ? OR starts_with(l.action, ? || '.'))", action);
  if (actor) addMember("actor_id", actor);
  if (target) addMember("target_id", target);
  if (from) add("l.created_at >= ?", from);
  if (to) add("l.created_at < ?", to);
  if (before) add("l.id < ?", before);
  params.push(limit);
  const { rows } = await db.query(
    `SELECT l.id, l.created_at, l.action, l.actor_id, l.actor_role, l.target_id, l.details, l.ip,
            a.ref AS actor_ref, a.pseudo AS actor_pseudo, t.ref AS target_ref, t.pseudo AS target_pseudo
     FROM admin_audit_log l
     LEFT JOIN users a ON a.id = l.actor_id
     LEFT JOIN users t ON t.id = l.target_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY l.id DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows.map((row) => ({ ...row, details: JSON.parse(open(row.details) || "{}"), ip: open(row.ip) }));
}

router.get("/", ...guard, validate({ query: { ...filters, before: uuid("Identifiant invalide.").optional(), limit: count(1, 100, 50) } }), async (req, res) => {
  try {
    const entries = await readLog(req.query, req.query.limit + 1);
    const hasMore = entries.length > req.query.limit;
    res.json({ entries: entries.slice(0, req.query.limit), has_more: hasMore });
  } catch (err) {
    console.error("GET /dev/audit:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const FAILURES = ["auth.login.failed", "auth.2fa.failed"];
const SECURITY_ACTIONS = [...FAILURES, "auth.login.locked", "auth.2fa.locked", "auth.login.new_device", "rate_limit.hit"];
const TOP = 10;
// shortcut: addresses are encrypted, so they are counted here on the last 5000 failures only; store a keyed digest beside them if that gets too few.
const MAX_FAILURES_READ = 5000;

router.get("/security", ...guard, validate({ query: { days: count(1, 30, 7) } }), async (req, res) => {
  try {
    const since = "created_at >= NOW() - $2::int * INTERVAL '1 day'";
    const [counts, accounts, failures] = await Promise.all([
      db.query(`SELECT action, COUNT(*)::int AS count FROM admin_audit_log WHERE action = ANY($1) AND ${since} GROUP BY action`, [SECURITY_ACTIONS, req.query.days]),
      db.query(
        `SELECT f.target_id, u.ref, u.pseudo, f.count, f.last_at
         FROM (SELECT target_id, COUNT(*)::int AS count, MAX(created_at) AS last_at
               FROM admin_audit_log WHERE action = ANY($1) AND ${since} GROUP BY target_id) f
         LEFT JOIN users u ON u.id = f.target_id
         ORDER BY f.count DESC, f.last_at DESC LIMIT ${TOP}`,
        [FAILURES, req.query.days],
      ),
      db.query(
        `SELECT ip, target_id, created_at FROM admin_audit_log WHERE action = ANY($1) AND ${since} ORDER BY id DESC LIMIT ${MAX_FAILURES_READ}`,
        [FAILURES, req.query.days],
      ),
    ]);
    const byIp = new Map();
    for (const row of failures.rows) {
      const ip = open(row.ip);
      if (!ip) continue;
      const seen = byIp.get(ip) || { ip, count: 0, targets: new Set(), last_at: row.created_at };
      seen.count += 1;
      if (row.target_id) seen.targets.add(row.target_id);
      byIp.set(ip, seen);
    }
    res.json({
      counts: { ...Object.fromEntries(SECURITY_ACTIONS.map((action) => [action, 0])), ...Object.fromEntries(counts.rows.map((row) => [row.action, row.count])) },
      accounts: accounts.rows,
      ips: [...byIp.values()].sort((a, b) => b.count - a.count).slice(0, TOP).map(({ targets, ...rest }) => ({ ...rest, accounts: targets.size })),
    });
  } catch (err) {
    console.error("GET /dev/audit/security:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const COLUMNS = ["created_at", "action", "actor_ref", "actor_id", "actor_role", "target_ref", "target_id", "ip", "details"];

const csvCell = (value) => {
  let cell = value instanceof Date ? value.toISOString() : typeof value === "object" && value ? JSON.stringify(value) : String(value ?? "");
  // Spreadsheets run a cell that starts like a formula, and an identifier typed at login lands here.
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replaceAll('"', '""')}"`;
};

router.get("/export", ...guard, requireFreshCode, validate({ query: filters }), async (req, res) => {
  try {
    const entries = await readLog(req.query, EXPORT_MAX + 1);
    if (entries.length > EXPORT_MAX)
      return res.status(400).json({ error: `Plus de ${EXPORT_MAX} lignes : choisissez une période plus courte.` });
    // No export without a trace.
    if (!(await logAdminAction(req, "audit.export", null, { ...req.query, rows: entries.length })))
      return res.status(500).json({ error: "Erreur serveur." });
    const lines = [COLUMNS.join(";"), ...entries.map((entry) => COLUMNS.map((column) => csvCell(entry[column])).join(";"))];
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", 'attachment; filename="stdhub-audit.csv"');
    res.type("text/csv").send(`\uFEFF${lines.join("\r\n")}\r\n`);
  } catch (err) {
    console.error("GET /dev/audit/export:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
