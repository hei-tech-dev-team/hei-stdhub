const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, z, text, uuid } = require("../middleware/validate");
const { uuidParams } = require("../services/ids");
const { encrypt, decrypt } = require("../services/crypto");
const { limiter, byUser } = require("../services/rateLimit");
const { logAdminAction } = require("../services/auditLog");
const { alertPrivileged } = require("../services/notificationService");
const { setSuspended } = require("../services/sessionService");
const { LIMITS } = require("../../shared/limits");

const router = express.Router();
uuidParams(router, "id");

const kind = z.enum(["post", "message", "user"], { error: "Type de contenu inconnu." });
const PAGE = 50;

// What $2 can see of target $1, and did not write. A private message can only be reported by
// the member who received it: that is what lets an admin read it.
const TARGETS = {
  post: `SELECT author_id, concat_ws(E'\\n\\n', title, content) AS content FROM posts
         WHERE id = $1 AND deleted_at IS NULL AND author_id IS DISTINCT FROM $2`,
  message: `SELECT sender_id AS author_id, content FROM messages
            WHERE id = $1 AND (is_global OR receiver_id = $2) AND sender_id IS DISTINCT FROM $2`,
  user: "SELECT id AS author_id, NULL AS content FROM users WHERE id = $1 AND deleted_at IS NULL AND id <> $2",
};

const reportLimiter = limiter({
  name: "content-report",
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: byUser,
  message: { error: "Limite de 20 signalements par heure atteinte." },
});

router.post(
  "/reports",
  auth,
  requirePermission("content:report", "content"),
  validate({ body: { kind, target_id: uuid("Contenu requis."), reason: text(LIMITS.moderationReason, "Motif requis.") } }),
  reportLimiter,
  async (req, res) => {
    const { kind, target_id: targetId, reason } = req.body;
    try {
      const { rows } = await db.query(TARGETS[kind], [targetId, req.user.id]);
      if (!rows.length) return res.status(404).json({ error: "Contenu introuvable." });
      const { author_id: authorId, content } = rows[0];
      // The text is kept as reported: its author may edit or delete it before the review.
      const { rowCount } = await db.query(
        `INSERT INTO content_reports (reporter_id, kind, target_id, author_id, reason, content)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [req.user.id, kind, targetId, authorId, encrypt(reason), kind === "post" ? encrypt(content) : content],
      );
      if (rowCount)
        await alertPrivileged("Nouveau signalement", "Un membre a signalé un contenu ou un compte.", "/admin?tab=reports").catch((err) =>
          console.error("content report alert:", err.message),
        );
      res.status(201).json({ success: true });
    } catch (err) {
      console.error("POST /moderation/reports:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    }
  },
);

// Nobody reviews a report about themselves, and only developers review one about an admin or a
// developer, as in routes/admin.js. $1: the reviewer, $2: whether they are a developer.
const REVIEWABLE = `content_reports r LEFT JOIN users a ON a.id = r.author_id
  WHERE r.author_id IS DISTINCT FROM $1 AND ($2::boolean OR a.role IS NULL OR a.role NOT IN ('admin', 'developer'))`;
const reviewer = (req) => [req.user.id, req.user.role === "developer"];

/** One entry per reported target, longest waiting first. */
router.get("/reports", auth, requirePermission("content:review", "content"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT r.kind, r.target_id, MIN(r.created_at) AS first_reported_at,
              a.id AS author_id, a.ref AS author_ref, a.pseudo AS author_pseudo, a.suspended_at AS author_suspended_at,
              (array_agg(r.content ORDER BY r.id))[1] AS content,
              CASE r.kind
                WHEN 'post' THEN EXISTS (SELECT 1 FROM posts p WHERE p.id = r.target_id AND p.deleted_at IS NULL)
                WHEN 'message' THEN EXISTS (SELECT 1 FROM messages m WHERE m.id = r.target_id)
                ELSE FALSE
              END AS removable,
              (SELECT COALESCE(json_agg(json_build_object('url', f.url, 'filename', f.file_name) ORDER BY f.id), '[]')
               FROM post_attachments f WHERE r.kind = 'post' AND f.post_id = r.target_id) AS attachments,
              json_agg(json_build_object('ref', (SELECT u.ref FROM users u WHERE u.id = r.reporter_id), 'reason', r.reason) ORDER BY r.id) AS reports
       FROM ${REVIEWABLE}
       GROUP BY r.kind, r.target_id, a.id
       ORDER BY first_reported_at LIMIT $3`,
      [...reviewer(req), PAGE + 1],
    );
    res.set("Cache-Control", "private, no-store").json({
      items: rows.slice(0, PAGE).map((row) => ({
        ...row,
        content: decrypt(row.content),
        reports: row.reports.map((r) => ({ ...r, reason: decrypt(r.reason) })),
      })),
      has_more: rows.length > PAGE,
    });
  } catch (err) {
    console.error("GET /moderation/reports:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

/** Does nothing when the content is already gone. */
async function removeContent(kind, id, io) {
  if (kind === "post") return db.query("UPDATE posts SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL", [id]);
  const { rows } = await db.query("DELETE FROM messages WHERE id = $1 RETURNING is_global, sender_id, receiver_id", [id]);
  if (!rows.length) return;
  const [{ is_global: isGlobal, sender_id: senderId, receiver_id: receiverId }] = rows;
  io?.to(isGlobal ? "global-chat" : [`user:${senderId}`, `user:${receiverId}`]).emit("message:deleted", { messageId: id, isGlobal, senderId, receiverId });
}

// Closing without action changes nothing for the reported member: no fresh code needed.
const freshCodeToAct = (req, res, next) => (req.body.action === "dismiss" ? next() : requireFreshCode(req, res, next));

/** Closes every report on the target. The audit log is the history: the reports, and the copied text, are deleted. */
router.post(
  "/reports/:kind/:id/resolve",
  auth,
  requirePermission("content:review", "content"),
  validate({ params: z.looseObject({ kind }), body: { action: z.enum(["dismiss", "remove", "suspend"], { error: "Action inconnue." }) } }),
  freshCodeToAct,
  async (req, res) => {
    const { kind, id } = req.params;
    const { action } = req.body;
    const io = req.app.get("io");
    try {
      const { rows } = await db.query(
        `SELECT r.id, r.reason, r.author_id, a.ref AS author, (SELECT u.ref FROM users u WHERE u.id = r.reporter_id) AS reporter
         FROM ${REVIEWABLE} AND r.kind = $3 AND r.target_id = $4 ORDER BY r.id`,
        [...reviewer(req), kind, id],
      );
      if (!rows.length) return res.status(404).json({ error: "Signalement introuvable ou déjà traité." });
      const { author, author_id: authorId } = rows[0];
      if (action === "remove" && kind === "user") return res.status(400).json({ error: "Un compte ne se retire pas : suspendez-le." });
      if (action === "suspend" && !authorId) return res.status(400).json({ error: "Aucun compte à suspendre." });

      // Recorded first: nothing is done without a trace.
      const details = { kind, author, reports: rows.map((r) => ({ by: r.reporter, reason: decrypt(r.reason) })) };
      if (!(await logAdminAction(req, `moderation.report.${action}`, id, details))) return res.status(500).json({ error: "Erreur serveur." });

      if (action === "remove") await removeContent(kind, id, io);
      if (action === "suspend") await setSuspended(authorId, true, io);
      // Only those shown above: a report that arrived meanwhile stays in the queue.
      await db.query("DELETE FROM content_reports WHERE id = ANY($1)", [rows.map((r) => r.id)]);
      res.json({ success: true });
    } catch (err) {
      console.error("POST /moderation/reports resolve:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    }
  },
);

module.exports = router;
