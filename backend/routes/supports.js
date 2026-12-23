const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, text } = require("../middleware/validate");
const { LIMITS } = require("../../shared/limits");

const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");

// Support links are rendered as href for every student: https only (#139).
const isHttpsUrl = (value) => {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

const REQUIRED = "UE, label et URL requis.";
const supportBody = {
  ue: text(LIMITS.ue, REQUIRED),
  label: text(LIMITS.supportLabel, REQUIRED),
  url: text(LIMITS.supportUrl, REQUIRED).refine(isHttpsUrl, "Le lien doit être une URL https."),
};

// Get support links for a specific UE
router.get("/:ue", auth, requirePermission("support:read", "support"), validate({ params: { ue: text(LIMITS.ue) } }), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT s.*, u.pseudo AS author_pseudo
       FROM supports s LEFT JOIN users u ON s.author_id = u.id
       WHERE s.ue=$1 ORDER BY s.created_at ASC`,
      [req.params.ue],
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Teachers and admins can add support links
router.post("/", auth, requirePermission("support:create", "support"), validate({ body: supportBody }), async (req, res) => {
  const { ue, label, url } = req.body;

  try {
    const { rows } = await db.query(
      `INSERT INTO supports (ue,label,url,author_id)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [ue, label, url, req.user.id],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Ownership context for support:delete: a teacher may only delete their own
// links, an admin any. Unknown ids carry no owner, so the handler answers 404.
const supportOwnershipContext = async (req) => {
  const { rows } = await db.query("SELECT author_id FROM supports WHERE id=$1", [req.params.id]);
  return rows.length ? { ownerId: rows[0].author_id, userId: req.user.id } : {};
};

// Teachers (own links) and admins can delete support links
router.delete("/:id", auth, requirePermission("support:delete", "support", supportOwnershipContext), async (req, res) => {
  try {
    const { rowCount } = await db.query("DELETE FROM supports WHERE id=$1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Support introuvable." });
    res.json({ message: "Support supprimé." });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
