const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, text, uuid, page } = require("../middleware/validate");
const { uuidParams, isUuid } = require("../services/ids");
const { encrypt } = require("../services/crypto");
const { logAdminAction } = require("../services/auditLog");
const { LIMITS } = require("../../shared/limits");
const {
  CATEGORIES,
  STATUSES,
  PRIORITIES,
  STATUS_LABELS,
  openReport,
  reportSummary,
  openMessages,
  openNotes,
  emitToDevelopers,
  notifyReporters,
  allowedTransition,
} = require("../services/reportService");

const router = express.Router();
uuidParams(router, "id");

const category = z.enum(CATEGORIES, { error: "Catégorie invalide." });
const status = z.enum(STATUSES, { error: "Statut invalide." });
const priority = z.enum(PRIORITIES, { error: "Priorité invalide." });
const githubUrl = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/[0-9]+$/;

const listQuery = {
  ...page,
  status: status.optional(),
  category: category.optional(),
  priority: priority.optional(),
  assignee: str(40).optional(),
};

const patchBody = z
  .object({
    status: status.optional(),
    priority: priority.optional(),
    assignee_id: uuid("Assigné invalide.").nullable().optional(),
    github_issue_url: z
      .union([z.literal(""), z.null(), str(500).regex(githubUrl, "Lien GitHub invalide.")])
      .optional(),
    closed_reason: z
      .enum(["resolved", "abuse", "duplicate", "other"], { error: "Motif invalide." })
      .optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    error: "Aucune modification.",
  });

const guard = [auth, requirePermission("report:manage", "report")];

router.get("/assignees", ...guard, async (_req, res) => {
  try {
    const { rows } = await db.query(
      "SELECT id, pseudo, ref FROM users WHERE role = 'developer' ORDER BY pseudo ASC",
    );
    res.json({ assignees: rows });
  } catch (err) {
    console.error("GET /dev/reports/assignees:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/", ...guard, validate({ query: listQuery }), async (req, res) => {
  const { status: statusFilter, category: categoryFilter, priority: priorityFilter, assignee, limit, offset } = req.query;
  try {
    const params = [];
    let where = "WHERE r.duplicate_of_id IS NULL";
    const add = (clause, value) => {
      params.push(value);
      where += ` AND ${clause} $${params.length}`;
    };
    if (statusFilter) add("r.status =", statusFilter);
    if (categoryFilter) add("r.category =", categoryFilter);
    if (priorityFilter) add("r.priority =", priorityFilter);
    if (assignee === "unassigned") where += " AND r.assignee_id IS NULL";
    else if (assignee === "me") add("r.assignee_id =", req.user.id);
    else if (assignee) {
      if (!isUuid(assignee)) return res.status(400).json({ error: "Assigné invalide." });
      add("r.assignee_id =", assignee);
    }
    const count = await db.query(`SELECT COUNT(*)::int AS total FROM reports r ${where}`, params);
    const queryParams = [...params, limit, offset];
    const { rows } = await db.query(
      `SELECT r.id, r.category, r.title, r.description, r.status, r.priority,
              r.assignee_id, r.created_at, r.updated_at, r.duplicate_of_id,
              u.pseudo AS reporter_pseudo, u.ref AS reporter_ref,
              a.pseudo AS assignee_pseudo,
              (SELECT COUNT(*)::int FROM reports d WHERE d.duplicate_of_id = r.id) AS duplicates_count
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       LEFT JOIN users a ON a.id = r.assignee_id
       ${where}
       ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                r.updated_at DESC
       LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length}`,
      queryParams,
    );
    res.json({
      reports: rows.map((row) => ({
        ...reportSummary(row),
        priority: row.priority,
        assignee_id: row.assignee_id,
        assignee_pseudo: row.assignee_pseudo,
        reporter_pseudo: row.reporter_pseudo,
        reporter_ref: row.reporter_ref,
        duplicates_count: row.duplicates_count,
      })),
      total: count.rows[0]?.total || 0,
    });
  } catch (err) {
    console.error("GET /dev/reports:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/:id", ...guard, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT r.*, u.pseudo AS reporter_pseudo, u.ref AS reporter_ref, u.role AS reporter_role,
              a.pseudo AS assignee_pseudo, a.ref AS assignee_ref
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       LEFT JOIN users a ON a.id = r.assignee_id
       WHERE r.id = $1`,
      [req.params.id],
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: "Signalement introuvable." });
    if (row.category === "security") {
      await logAdminAction(req, "report.security.view", row.id, {});
    }
    const report = openReport(row);
    const rootId = row.duplicate_of_id || row.id;
    const duplicates = row.duplicate_of_id
      ? (
          await db.query(
            `SELECT r.id, r.status, r.created_at, u.pseudo AS reporter_pseudo, u.ref AS reporter_ref
             FROM reports r JOIN users u ON u.id = r.reporter_id
             WHERE r.duplicate_of_id = $1 ORDER BY r.merged_at ASC`,
            [rootId],
          )
        ).rows
      : (
          await db.query(
            `SELECT r.id, r.status, r.created_at, u.pseudo AS reporter_pseudo, u.ref AS reporter_ref
             FROM reports r JOIN users u ON u.id = r.reporter_id
             WHERE r.duplicate_of_id = $1 ORDER BY r.merged_at ASC`,
            [row.id],
          )
        ).rows;
    const groupIds = [rootId, ...duplicates.map((item) => item.id)];
    const [messages, notes, events, attachments] = await Promise.all([
      db.query(
        `SELECT rm.id, rm.report_id, rm.body, rm.author_side, rm.author_role, rm.created_at,
                rm.copied_from_id, COALESCE(au.pseudo, 'Équipe dev') AS author_name,
                ru.pseudo AS reporter_pseudo, ru.ref AS reporter_ref
         FROM report_messages rm
         JOIN reports rr ON rr.id = rm.report_id
         JOIN users ru ON ru.id = rr.reporter_id
         LEFT JOIN users au ON au.id = rm.author_id
         WHERE rm.report_id = ANY($1::uuid[]) AND rm.copied_from_id IS NULL
         ORDER BY rm.created_at ASC, rm.id ASC`,
        [groupIds],
      ),
      db.query(
        `SELECT n.id, n.report_id, n.body, n.created_at, COALESCE(u.pseudo, 'Équipe dev') AS author_name
         FROM report_internal_notes n
         LEFT JOIN users u ON u.id = n.author_id
         WHERE n.report_id = ANY($1::uuid[])
         ORDER BY n.created_at ASC, n.id ASC`,
        [groupIds],
      ),
      db.query(
        `SELECT type, from_status, to_status, created_at
         FROM report_events WHERE report_id = $1 ORDER BY created_at ASC, id ASC`,
        [row.id],
      ),
      db.query(
        `SELECT id, report_id, mime_type, size_bytes, created_at
         FROM report_attachments WHERE report_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
        [groupIds],
      ),
    ]);
    res.json({
      report: {
        ...report,
        reporter_pseudo: row.reporter_pseudo,
        reporter_ref: row.reporter_ref,
        reporter_role: row.reporter_role,
        assignee_pseudo: row.assignee_pseudo,
        assignee_ref: row.assignee_ref,
        context: row.context || {},
        canonical_id: rootId,
        duplicates_count: duplicates.length,
      },
      duplicates,
      messages: openMessages(messages.rows),
      notes: openNotes(notes.rows),
      events: events.rows,
      attachments: attachments.rows,
    });
  } catch (err) {
    console.error("GET /dev/reports/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/:id", ...guard, validate({ body: patchBody }), async (req, res) => {
  const fields = req.body;
  let client;
  try {
    client = await db.pool.connect();
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM reports WHERE id = $1 FOR UPDATE", [req.params.id]);
    const report = rows[0];
    if (!report) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Signalement introuvable." });
    }
    if (report.duplicate_of_id) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Traitez le signalement d'origine." });
    }
    const { rows: children } = await client.query(
      "SELECT * FROM reports WHERE duplicate_of_id = $1 FOR UPDATE",
      [report.id],
    );
    const group = [report, ...children];
    const nextStatus = fields.status ?? report.status;
    if (fields.status && !allowedTransition(report.status, nextStatus)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Transition de statut invalide." });
    }
    if (fields.closed_reason && nextStatus !== "closed") {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Motif réservé à la clôture." });
    }
    const nextPriority = fields.priority ?? report.priority;
    if (report.category === "security" && !["high", "urgent"].includes(nextPriority)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Un signalement sécurité reste en priorité haute." });
    }
    if (fields.assignee_id) {
      const { rows: dev } = await client.query(
        "SELECT id FROM users WHERE id = $1 AND role = 'developer'",
        [fields.assignee_id],
      );
      if (!dev.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Assigné invalide." });
      }
    }
    const nextGithub =
      fields.github_issue_url !== undefined ? fields.github_issue_url || null : report.github_issue_url;
    const nextReason =
      nextStatus === "closed"
        ? fields.closed_reason ?? (report.status === "closed" ? report.closed_reason : "other")
        : null;
    const now = new Date();
    await client.query(
      "UPDATE reports SET priority = $2, assignee_id = $3, github_issue_url = $4 WHERE id = $1",
      [report.id, nextPriority, fields.assignee_id !== undefined ? fields.assignee_id : report.assignee_id, nextGithub],
    );
    for (const member of group) {
      if (member.status !== nextStatus) {
        let resolvedAt = member.resolved_at;
        let closedAt = member.closed_at;
        if (nextStatus === "in_progress") {
          resolvedAt = null;
          closedAt = null;
        } else if (nextStatus === "resolved") {
          resolvedAt = member.status === "resolved" ? member.resolved_at : now;
          closedAt = null;
        } else if (nextStatus === "closed") {
          closedAt = now;
          if (member.status !== "resolved" && member.status !== "closed") resolvedAt = null;
        }
        await client.query(
          `UPDATE reports
           SET status = $2, resolved_at = $3, closed_at = $4, closed_reason = $5, updated_at = NOW()
           WHERE id = $1`,
          [member.id, nextStatus, resolvedAt, closedAt, nextReason],
        );
        await client.query(
          `INSERT INTO report_events (report_id, type, actor_id, from_status, to_status)
           VALUES ($1, 'status_changed', $2, $3, $4)`,
          [member.id, req.user.id, member.status, nextStatus],
        );
      } else if (member.id === report.id && nextStatus === "closed" && nextReason !== member.closed_reason) {
        await client.query("UPDATE reports SET closed_reason = $2 WHERE id = $1", [report.id, nextReason]);
      }
    }
    await client.query("COMMIT");
    await logAdminAction(req, "report.update", report.id, {
      fields: Object.keys(fields),
      status: nextStatus,
      priority: nextPriority,
    });
    if (fields.status && fields.status !== report.status) {
      const io = req.app.get("io");
      const label = STATUS_LABELS[nextStatus] || nextStatus;
      await notifyReporters(
        io,
        group.map((member) => ({ id: member.id, reporter_id: member.reporter_id, actorId: req.user.id })),
        {
          title: "Signalement mis à jour",
          body: `Votre signalement est maintenant ${label}.`,
          type: "report_status",
          kind: "status",
        },
      ).catch(() => {});
    }
    await emitToDevelopers(req.app.get("io"), { reportId: report.id, kind: "updated" });
    res.json({ success: true, status: nextStatus });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("PATCH /dev/reports/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  } finally {
    client?.release();
  }
});

router.post(
  "/:id/messages",
  ...guard,
  validate({ body: { body: text(LIMITS.reportMessage, "Message requis."), include_linked: z.boolean().optional().default(true) } }),
  async (req, res) => {
    let client;
    try {
      client = await db.pool.connect();
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT id, reporter_id, duplicate_of_id FROM reports WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      const found = rows[0];
      if (!found) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Signalement introuvable." });
      }
      const rootId = found.duplicate_of_id || found.id;
      const { rows: rootRows } = await client.query(
        "SELECT id, reporter_id FROM reports WHERE id = $1 FOR UPDATE",
        [rootId],
      );
      const root = rootRows[0];
      if (!root) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Signalement introuvable." });
      }
      const targets = [root];
      if (req.body.include_linked) {
        const { rows: linked } = await client.query(
          "SELECT id, reporter_id FROM reports WHERE duplicate_of_id = $1 FOR UPDATE",
          [root.id],
        );
        targets.push(...linked);
      }
      const report = root;
      const encrypted = encrypt(req.body.body);
      const { rows: firstRows } = await client.query(
        `INSERT INTO report_messages (report_id, author_id, author_side, author_role, body)
         VALUES ($1, $2, 'staff', $3, $4)
         RETURNING id, report_id, body, author_side, author_role, created_at`,
        [report.id, req.user.id, req.user.role, encrypted],
      );
      const first = firstRows[0];
      for (const target of targets.slice(1)) {
        await client.query(
          `INSERT INTO report_messages (report_id, author_id, author_side, author_role, body, copied_from_id)
           VALUES ($1, $2, 'staff', $3, $4, $5)`,
          [target.id, req.user.id, req.user.role, encrypted, first.id],
        );
      }
      await client.query(
        "UPDATE reports SET updated_at = NOW() WHERE id = ANY($1::uuid[])",
        [targets.map((target) => target.id)],
      );
      await client.query("COMMIT");
      await logAdminAction(req, "report.reply", report.id, { targets: targets.length });
      const io = req.app.get("io");
      await notifyReporters(
        io,
        targets.map((target) => ({ id: target.id, reporter_id: target.reporter_id, actorId: req.user.id })),
        {
          title: "Nouvelle réponse à votre signalement",
          body: "L'équipe dev a répondu dans votre fil.",
          type: "report_reply",
          kind: "message",
        },
      ).catch(() => {});
      await emitToDevelopers(io, { reportId: report.id, kind: "message" });
      res.status(201).json({
        message: {
          id: first.id,
          report_id: first.report_id,
          body: req.body.body,
          author_side: "staff",
          author_role: req.user.role,
          author_name: req.user.pseudo || "Équipe dev",
          created_at: first.created_at,
        },
      });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("POST /dev/reports/:id/messages:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    } finally {
      client?.release();
    }
  },
);

router.post(
  "/:id/notes",
  ...guard,
  validate({ body: { body: text(LIMITS.reportNote, "Note requise.") } }),
  async (req, res) => {
    try {
      const { rows: found } = await db.query("SELECT id FROM reports WHERE id = $1", [req.params.id]);
      if (!found.length) return res.status(404).json({ error: "Signalement introuvable." });
      const { rows } = await db.query(
        `INSERT INTO report_internal_notes (report_id, author_id, body)
         VALUES ($1, $2, $3)
         RETURNING id, report_id, body, created_at`,
        [req.params.id, req.user.id, encrypt(req.body.body)],
      );
      await logAdminAction(req, "report.note", req.params.id, {});
      res.status(201).json({
        note: {
          ...rows[0],
          body: req.body.body,
          author_name: req.user.pseudo || "Équipe dev",
        },
      });
    } catch (err) {
      console.error("POST /dev/reports/:id/notes:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    }
  },
);

router.post(
  "/:id/merge",
  ...guard,
  validate({ body: { canonical_id: uuid("Signalement cible invalide.") } }),
  async (req, res) => {
    const targetId = req.params.id;
    const canonicalId = req.body.canonical_id;
    if (targetId === canonicalId) return res.status(400).json({ error: "Un signalement ne peut pas être son propre doublon." });
    let client;
    try {
      client = await db.pool.connect();
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT * FROM reports WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
        [[targetId, canonicalId]],
      );
      const target = rows.find((row) => row.id === targetId);
      const canonical = rows.find((row) => row.id === canonicalId);
      if (!target || !canonical) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Signalement introuvable." });
      }
      if (target.duplicate_of_id || canonical.duplicate_of_id) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Regroupement de doublons invalide." });
      }
      const { rows: children } = await client.query(
        "SELECT id FROM reports WHERE duplicate_of_id = $1",
        [targetId],
      );
      if (children.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Ce signalement a déjà des doublons." });
      }
      if ((target.category === "security") !== (canonical.category === "security")) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Un signalement sécurité ne peut être regroupé qu'avec un autre signalement sécurité." });
      }
      await client.query(
        `UPDATE reports
         SET duplicate_of_id = $2, merged_at = NOW(), status = $3, priority = $4,
             closed_reason = $5, resolved_at = $6, closed_at = $7, updated_at = NOW()
         WHERE id = $1`,
        [
          targetId,
          canonicalId,
          canonical.status,
          canonical.priority,
          canonical.closed_reason,
          canonical.resolved_at,
          canonical.closed_at,
        ],
      );
      await client.query(
        `INSERT INTO report_messages (report_id, author_id, author_side, author_role, body, copied_from_id, created_at)
         SELECT $1, author_id, author_side, author_role, body, id, created_at
         FROM report_messages
         WHERE report_id = $2 AND author_side = 'staff'
         ORDER BY created_at ASC`,
        [targetId, canonicalId],
      );
      await client.query(
        `INSERT INTO report_events (report_id, type, actor_id, from_status, to_status)
         VALUES ($1, 'merged', $2, $3, $4)`,
        [targetId, req.user.id, target.status, canonical.status],
      );
      if (target.status !== canonical.status) {
        await client.query(
          `INSERT INTO report_events (report_id, type, actor_id, from_status, to_status)
           VALUES ($1, 'status_changed', $2, $3, $4)`,
          [targetId, req.user.id, target.status, canonical.status],
        );
      }
      await client.query("COMMIT");
      await logAdminAction(req, "report.merge", canonicalId, { duplicate_id: targetId });
      const io = req.app.get("io");
      await notifyReporters(
        io,
        [{ id: target.id, reporter_id: target.reporter_id, actorId: req.user.id }],
        {
          title: "Signalement regroupé",
          body: "Votre signalement a été regroupé avec un signalement similaire.",
          type: "report_status",
          kind: "merged",
        },
      ).catch(() => {});
      await emitToDevelopers(io, { reportId: canonicalId, kind: "merged" });
      res.json({ merged: true, canonical_id: canonicalId });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("POST /dev/reports/:id/merge:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    } finally {
      client?.release();
    }
  },
);

module.exports = router;
