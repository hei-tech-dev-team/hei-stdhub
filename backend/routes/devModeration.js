const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, z, text, uuid, count } = require("../middleware/validate");
const { uuidParams } = require("../services/ids");
const { openRows } = require("../services/crypto");
const { logAdminAction } = require("../services/auditLog");
const { LIMITS } = require("../../shared/limits");

const router = express.Router();
uuidParams(router, "id");
const guard = [auth, requirePermission("content:moderate", "content")];

// Private messages are out of reach on purpose: only `is_global` rows are ever read or removed.
const KINDS = {
  post: {
    from: "posts c LEFT JOIN users u ON u.id = c.author_id WHERE c.deleted_at IS NULL",
    columns: `c.title, c.content, c.as_bde,
      (SELECT COALESCE(json_agg(json_build_object('url', a.url, 'filename', a.file_name) ORDER BY a.id), '[]')
       FROM post_attachments a WHERE a.post_id = c.id) AS attachments`,
    fields: [],
    remove: "UPDATE posts SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
  },
  message: {
    from: "messages c LEFT JOIN users u ON u.id = c.sender_id WHERE c.is_global = TRUE",
    columns: "c.content",
    fields: ["content"],
    remove: "DELETE FROM messages WHERE id = $1 AND is_global = TRUE",
  },
};
const params = z.looseObject({ kind: z.enum(Object.keys(KINDS), { error: "Type de contenu inconnu." }) });

/** Newest first. Ids are time-ordered (uuidv7), so `before` is a stable cursor. */
router.get("/:kind", ...guard, validate({ params, query: { before: uuid("Identifiant invalide.").optional(), limit: count(1, 50, 20) } }), async (req, res) => {
  const { from, columns, fields } = KINDS[req.params.kind];
  try {
    const { rows } = await db.query(
      `SELECT c.id, c.created_at, ${columns}, u.id AS author_id, u.ref AS author_ref, u.pseudo AS author_pseudo
       FROM ${from} AND ($1::uuid IS NULL OR c.id < $1) ORDER BY c.id DESC LIMIT $2`,
      [req.query.before ?? null, req.query.limit + 1],
    );
    res.set("Cache-Control", "private, no-store").json({
      items: openRows(rows.slice(0, req.query.limit), fields),
      has_more: rows.length > req.query.limit,
    });
  } catch (err) {
    console.error("GET /dev/moderation:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/:kind/:id/remove", ...guard, validate({ params, body: { reason: text(LIMITS.moderationReason, "Motif requis.") } }), requireFreshCode, async (req, res) => {
  const { kind, id } = req.params;
  const { from, remove } = KINDS[kind];
  try {
    const { rows } = await db.query(`SELECT u.ref FROM ${from} AND c.id = $1`, [id]);
    if (!rows.length) return res.status(404).json({ error: "Contenu introuvable ou déjà retiré." });
    // Recorded first: nothing is removed without a trace.
    if (!(await logAdminAction(req, `moderation.${kind}.remove`, id, { reason: req.body.reason, author: rows[0].ref })))
      return res.status(500).json({ error: "Erreur serveur." });
    await db.query(remove, [id]);
    if (kind === "message") req.app.get("io")?.to("global-chat").emit("message:deleted", { messageId: id, isGlobal: true });
    res.json({ success: true });
  } catch (err) {
    console.error("POST /dev/moderation remove:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
