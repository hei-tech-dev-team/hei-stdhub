const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, str } = require("../middleware/validate");
const { limiter, byUser } = require("../services/rateLimit");
const { logAdminAction } = require("../services/auditLog");
const { revokeUserSessions, disconnectUser } = require("../services/sessionService");
const { openRows, USER_FIELDS } = require("../services/crypto");
const { LIMITS } = require("../../shared/limits");

const router = express.Router();

const accountLimiter = limiter({
  name: "account",
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: byUser,
  message: { error: "Trop de demandes, réessayez dans une heure." },
});

/** A member without a second factor confirms with their password alone. */
const freshCodeIfEnrolled = (req, res, next) => (req.user.two_factor ? requireFreshCode(req, res, next) : next());

const checkPassword = async (req, res, next) => {
  try {
    const { rows } = await db.query("SELECT password FROM users WHERE id = $1", [req.user.id]);
    if (await bcrypt.compare(req.body.password, rows[0].password)) return next();
    res.status(400).json({ error: "Mot de passe incorrect." });
  } catch (err) {
    console.error("account password check:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
};

const confirmed = [
  validate({ body: { password: str(LIMITS.password, "Mot de passe requis.").min(1, "Mot de passe requis.") } }),
  freshCodeIfEnrolled,
  accountLimiter,
  checkPassword,
];

// [section, query on the member's id, encrypted columns]. Columns are listed one by one: a new
// secret column must never end up in the file by itself.
const SECTIONS = [
  ["profile", "SELECT ref, nom, prenom, email, pseudo, role, ues, avatar, created_at, updated_at FROM users WHERE id = $1", USER_FIELDS],
  ["sessions", "SELECT ip, user_agent, created_at, last_used_at, revoked_at FROM sessions WHERE user_id = $1 ORDER BY created_at", ["ip", "user_agent"]],
  ["posts", `SELECT p.type, p.title, p.content, p.created_at, p.updated_at, p.deleted_at,
       (SELECT COALESCE(json_agg(json_build_object('file_name', a.file_name, 'url', a.url)), '[]') FROM post_attachments a WHERE a.post_id = p.id) AS attachments
     FROM posts p WHERE p.author_id = $1 ORDER BY p.created_at`],
  ["post_reactions", "SELECT post_id, kind, created_at FROM post_reactions WHERE user_id = $1 ORDER BY created_at"],
  ["global_messages", "SELECT content, created_at FROM messages WHERE sender_id = $1 AND is_global ORDER BY created_at", ["content"]],
  ["private_messages", `SELECT CASE WHEN m.sender_id = $1 THEN 'sent' ELSE 'received' END AS direction, u.pseudo AS contact, m.content, m.created_at, m.seen_at
     FROM messages m LEFT JOIN users u ON u.id = CASE WHEN m.sender_id = $1 THEN m.receiver_id ELSE m.sender_id END
     WHERE NOT m.is_global AND $1 IN (m.sender_id, m.receiver_id) ORDER BY m.created_at`, ["content"]],
  ["message_reactions", "SELECT message_id, emoji, created_at FROM message_reactions WHERE user_id = $1 ORDER BY created_at"],
  ["chat_favorites", "SELECT u.pseudo AS contact, f.created_at FROM chat_favorites f JOIN users u ON u.id = f.contact_id WHERE f.user_id = $1 ORDER BY f.created_at"],
  ["pings", `SELECT CASE WHEN p.sender_id = $1 THEN 'sent' ELSE 'received' END AS direction, u.pseudo AS contact, p.status, p.created_at, p.responded_at
     FROM pings p JOIN users u ON u.id = CASE WHEN p.sender_id = $1 THEN p.receiver_id ELSE p.sender_id END
     WHERE $1 IN (p.sender_id, p.receiver_id) ORDER BY p.created_at`],
  ["suggestions", "SELECT titre, contenu, statut, justification, created_at, updated_at FROM suggestions WHERE student_id = $1 ORDER BY created_at", ["titre", "contenu", "justification"]],
  ["supports", "SELECT ue, label, url, created_at FROM supports WHERE author_id = $1 ORDER BY created_at"],
  ["notifications", "SELECT type, title, body, is_read, created_at FROM push_notifications WHERE user_id = $1 ORDER BY created_at", ["title", "body"]],
  ["reports", "SELECT id, category, title, description, context, status, created_at, updated_at FROM reports WHERE reporter_id = $1 ORDER BY created_at", ["title", "description"]],
  ["report_messages", `SELECT m.report_id, m.author_side, m.body, m.created_at
     FROM report_messages m JOIN reports r ON r.id = m.report_id WHERE r.reporter_id = $1 ORDER BY m.created_at`, ["body"]],
];

const NOTES = [
  "Vos suggestions anonymes ne sont pas dans ce fichier : elles en sont exclues pour protéger votre anonymat.",
  "Les captures jointes à vos signalements se consultent dans « Mes signalements ».",
];

// The member's own data (#183). POST: the password travels in the body.
router.post(
  "/export",
  auth,
  requirePermission("user:read", "user"),
  ...confirmed,
  async (req, res) => {
    try {
      const data = { exported_at: new Date().toISOString(), notes: NOTES };
      for (const [name, sql, encrypted = []] of SECTIONS) {
        data[name] = openRows((await db.query(sql, [req.user.id])).rows, encrypted);
      }
      [data.profile] = data.profile;
      await logAdminAction(req, "account.export", req.user.id);
      res.set("Cache-Control", "no-store");
      res.attachment(`stdhub-${req.user.ref}.json`).send(JSON.stringify(data, null, 2));
    } catch (err) {
      console.error("POST /account/export:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    }
  },
);

// Hides the member from search, contacts and profiles until they log in again (#183).
// Messages and posts stay: others keep their conversations.
router.post("/deactivation", auth, requirePermission("user:edit", "user"), ...confirmed, async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE users SET deactivated_at = NOW() WHERE id = $1", [req.user.id]);
    await revokeUserSessions(req.user.id, "deactivated", { client, bumpVersion: false });
    await client.query("DELETE FROM push_subscriptions WHERE user_id = $1", [req.user.id]);
    await client.query("COMMIT");
    disconnectUser(req.app.get("io"), req.user.id, "deactivated");
    await logAdminAction(req, "account.deactivate", req.user.id);
    res.json({ success: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /account/deactivation:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  } finally {
    client.release();
  }
});

module.exports = router;
