const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, text, page } = require("../middleware/validate");
const { LIMITS } = require("../../shared/limits");
const { sendPushToUser } = require("../services/notificationService");
const { encrypt, openRow, openRows } = require("../services/crypto");

const REPORT_FIELDS = ["title", "description"];

const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");

const REQUIRED = "Titre et description requis.";
const createBody = {
  title: text(LIMITS.title, REQUIRED),
  description: text(LIMITS.description, REQUIRED),
  page: str(255).nullish(),
  severity: z.enum(["low", "medium", "high", "critical"], { error: "Sévérité invalide." }).default("medium"),
};
const status = z.enum(["open", "in_progress", "resolved", "closed"], { error: "Statut invalide." });

router.post("/", auth, requirePermission("bugReport:create", "bugReport"), validate({ body: createBody }), async (req, res) => {
  const { title, description, page, severity } = req.body;

  try {
    const { rows } = await db.query(
      `INSERT INTO bug_reports (reporter_id, title, description, page, severity)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [
        req.user.id,
        encrypt(title),
        encrypt(description),
        page || null,
        severity,
      ],
    );
    openRow(rows[0], REPORT_FIELDS);
    res.status(201).json(rows[0]);

    const { rows: devUsers } = await db.query(
      "SELECT id FROM users WHERE role = 'developer'"
    );
    for (const dev of devUsers) {
      sendPushToUser(dev.id, {
        title: "Nouveau bug report",
        body: `${title} (${severity})`,
        tag: `bug-report-${rows[0].id}`,
        url: "/admin",
        type: "bug_report",
      }).catch(() => {});
    }
  } catch (err) {
    console.error("ERREUR POST /bug-reports:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/", auth, requirePermission("bugReport:read", "bugReport"), validate({ query: { ...page, status: status.optional() } }), async (req, res) => {
  try {
    const { status, limit: pageLimit, offset: pageOffset } = req.query;
    let whereClause = "WHERE 1=1";
    const params = [];
    if (status) {
      params.push(status);
      whereClause += ` AND br.status = $${params.length}`;
    }
    params.push(pageLimit);
    params.push(pageOffset);
    const { rows } = await db.query(
      `SELECT br.*, u.pseudo AS reporter_pseudo, u.ref AS reporter_ref
       FROM bug_reports br
       LEFT JOIN users u ON br.reporter_id = u.id
       ${whereClause}
       ORDER BY br.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS total FROM bug_reports br ${whereClause}`,
      params.slice(0, -2),
    );
    res.json({ reports: openRows(rows, REPORT_FIELDS), total: countRows[0]?.total || 0 });
  } catch (err) {
    console.error("ERREUR GET /bug-reports:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/:id", auth, requirePermission("bugReport:update", "bugReport"), validate({ body: { status } }), async (req, res) => {
  const { status } = req.body;
  try {
    const resolvedAt = status === "resolved" ? new Date() : null;
    const { rows } = await db.query(
      `UPDATE bug_reports SET status = $1, resolved_at = $2 WHERE id = $3 RETURNING *`,
      [status, resolvedAt, req.params.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Report introuvable." });
    res.json(openRow(rows[0], REPORT_FIELDS));
  } catch (err) {
    console.error("ERREUR PATCH /bug-reports:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/:id", auth, requirePermission("bugReport:delete", "bugReport"), async (req, res) => {
  try {
    const { rows } = await db.query(
      "DELETE FROM bug_reports WHERE id = $1 RETURNING id",
      [req.params.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Report introuvable." });
    res.json({ success: true });
  } catch (err) {
    console.error("ERREUR DELETE /bug-reports:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
