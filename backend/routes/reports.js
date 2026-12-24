const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, text, uuid, page } = require("../middleware/validate");
const { uuidParams } = require("../services/ids");
const { encrypt } = require("../services/crypto");
const storage = require("../services/storage");
const { limiter, byUser } = require("../services/rateLimit");
const { can } = require("../../shared/permissions");
const { LIMITS } = require("../../shared/limits");
const {
  CATEGORIES,
  STATUSES,
  openReport,
  reportSummary,
  openMessages,
  notifyDevelopers,
} = require("../services/reportService");

const router = express.Router();
uuidParams(router, "id");

const category = z.enum(CATEGORIES, { error: "Catégorie invalide." });
const status = z.enum(STATUSES, { error: "Statut invalide." });

const contextSchema = z.object({
  route: str(LIMITS.reportRoute).optional(),
  app_version: str(LIMITS.reportVersion).optional(),
  browser: str(LIMITS.reportBrowser).optional(),
  os: str(LIMITS.reportBrowser).optional(),
  time: str(40).optional(),
  last_error_id: str(LIMITS.reportErrorId).nullish(),
});

const createBody = {
  category,
  description: text(LIMITS.description, "Description requise."),
  context: contextSchema.optional().default({}),
  attachment_ids: z.array(uuid("Pièce jointe invalide.")).max(3, "3 captures maximum.").default([]),
};

const listQuery = {
  ...page,
  status: status.optional(),
  category: category.optional(),
};

const messageBody = { body: text(LIMITS.reportMessage, "Message requis.") };

const createLimiter = limiter({
  name: "report-create",
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: byUser,
  message: { error: "Limite de 5 signalements par heure atteinte." },
});
const messageLimiter = limiter({
  name: "report-message",
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: byUser,
});
const uploadLimiter = limiter({
  name: "report-upload",
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: byUser,
});

const UUID_SEGMENT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function cleanContext(context) {
  const route = String(context.route || "/")
    .split(/[?#]/)[0]
    .replace(UUID_SEGMENT, "[id]")
    .replace(/^\/user\/[^/]+/, "/user/[ref]")
    .replace(/^\/reset-password\/[^/]+/, "/reset-password/[token]")
    .slice(0, LIMITS.reportRoute);
  const cleaned = { route, received_at: new Date().toISOString() };
  for (const key of ["app_version", "browser", "os", "time", "last_error_id"]) {
    if (context[key] != null && String(context[key]).trim() !== "") {
      cleaned[key] = String(context[key]).slice(0, key === "last_error_id" ? LIMITS.reportErrorId : 120);
    }
  }
  return cleaned;
}

function messageDto(row) {
  return {
    id: row.id,
    body: row.body,
    author_side: row.author_side,
    author_role: row.author_role,
    author_name: row.author_name || "Équipe dev",
    created_at: row.created_at,
  };
}

router.post(
  "/attachments",
  auth,
  requirePermission("report:create", "report"),
  uploadLimiter,
  storage.reportImages(),
  async (req, res) => {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "Capture requise." });
    const saved = [];
    const rows = [];
    let client;
    try {
      for (const file of files) {
        const stored = await storage.savePrivateFile(file, "reports");
        saved.push(stored);
        rows.push({
          storage_key: stored.key,
          resource_type: stored.resourceType,
          mime_type: file.mimetype,
          size_bytes: stored.size,
        });
      }
      client = await db.pool.connect();
      await client.query("BEGIN");
      const inserted = [];
      for (const row of rows) {
        const { rows: created } = await client.query(
          `INSERT INTO report_attachments
             (uploader_id, storage_key, resource_type, mime_type, size_bytes, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '24 hours')
           RETURNING id, mime_type, size_bytes, created_at`,
          [req.user.id, row.storage_key, row.resource_type, row.mime_type, row.size_bytes],
        );
        inserted.push(created[0]);
      }
      await client.query("COMMIT");
      res.status(201).json({ attachments: inserted });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      await Promise.all(saved.map((item) => storage.removePrivateFile(item.key, item.resourceType)));
      console.error("POST /reports/attachments:", err.message);
      res.status(500).json({ error: "Upload échoué." });
    } finally {
      client?.release();
    }
  },
);

router.get("/attachments/:id", auth, requirePermission("report:read", "report"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT ra.id, ra.uploader_id, ra.report_id, ra.storage_key, ra.resource_type,
              ra.mime_type, r.reporter_id
       FROM report_attachments ra
       LEFT JOIN reports r ON r.id = ra.report_id
       WHERE ra.id = $1`,
      [req.params.id],
    );
    const attachment = rows[0];
    if (!attachment) return res.status(404).json({ error: "Capture introuvable." });
    const owner = attachment.report_id ? attachment.reporter_id === req.user.id : attachment.uploader_id === req.user.id;
    if (!owner && !can(req.user, "report:manage", "report")) {
      return res.status(404).json({ error: "Capture introuvable." });
    }
    const target = storage.privateFileTarget(
      attachment.storage_key,
      attachment.resource_type,
      attachment.mime_type,
    );
    if (!target) return res.status(404).json({ error: "Capture introuvable." });
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Content-Disposition", 'inline; filename="capture"');
    res.type(attachment.mime_type);
    if (target.url) {
      // Relayed, not redirected: the site's CSP does not allow api.cloudinary.com (10 MB max).
      const upstream = await fetch(target.url, { signal: AbortSignal.timeout(15000) });
      if (!upstream.ok) return res.status(404).json({ error: "Capture introuvable." });
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    }
    res.sendFile(target.path, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: "Capture introuvable." });
    });
  } catch (err) {
    console.error("GET /reports/attachments/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/attachments/:id", auth, requirePermission("report:create", "report"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `DELETE FROM report_attachments
       WHERE id = $1 AND uploader_id = $2 AND report_id IS NULL
       RETURNING storage_key, resource_type`,
      [req.params.id, req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Capture introuvable." });
    await storage.removePrivateFile(rows[0].storage_key, rows[0].resource_type);
    res.json({ success: true });
  } catch (err) {
    console.error("DELETE /reports/attachments/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/", auth, requirePermission("report:create", "report"), validate({ body: createBody }), createLimiter, async (req, res) => {
  const attachmentIds = [...new Set(req.body.attachment_ids)];
  const context = cleanContext(req.body.context || {});
  const priority = req.body.category === "security" ? "high" : "normal";
  let client;
  try {
    client = await db.pool.connect();
    await client.query("BEGIN");
    if (attachmentIds.length) {
      const { rows } = await client.query(
        `SELECT id FROM report_attachments
         WHERE id = ANY($1::uuid[]) AND uploader_id = $2 AND report_id IS NULL
           AND (expires_at IS NULL OR expires_at > NOW())
         FOR UPDATE`,
        [attachmentIds, req.user.id],
      );
      if (rows.length !== attachmentIds.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Pièce jointe invalide ou expirée." });
      }
    }
    const { rows } = await client.query(
      `INSERT INTO reports (reporter_id, category, description, context, priority)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING *`,
      [req.user.id, req.body.category, encrypt(req.body.description), JSON.stringify(context), priority],
    );
    const report = rows[0];
    if (attachmentIds.length) {
      await client.query(
        `UPDATE report_attachments SET report_id = $1, expires_at = NULL
         WHERE id = ANY($2::uuid[]) AND uploader_id = $3`,
        [report.id, attachmentIds, req.user.id],
      );
    }
    await client.query(
      "INSERT INTO report_events (report_id, type, to_status, actor_id) VALUES ($1, 'created', 'received', $2)",
      [report.id, req.user.id],
    );
    await client.query("COMMIT");
    const io = req.app.get("io");
    await notifyDevelopers(io, {
      title: "Nouveau signalement",
      body: "Un signalement est à traiter dans la console dev.",
      type: "report_new",
      reportId: report.id,
      kind: "new",
    }).catch(() => {});
    res.status(201).json({ report: reportSummary(report) });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("POST /reports:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  } finally {
    client?.release();
  }
});

router.get("/", auth, requirePermission("report:read", "report"), validate({ query: listQuery }), async (req, res) => {
  const { status: statusFilter, category: categoryFilter, limit, offset } = req.query;
  try {
    const params = [req.user.id];
    let where = "WHERE reporter_id = $1";
    if (statusFilter) {
      params.push(statusFilter);
      where += ` AND status = $${params.length}`;
    }
    if (categoryFilter) {
      params.push(categoryFilter);
      where += ` AND category = $${params.length}`;
    }
    const count = await db.query(`SELECT COUNT(*)::int AS total FROM reports ${where}`, params);
    const queryParams = [...params, limit, offset];
    const { rows } = await db.query(
      `SELECT id, category, title, description, status, created_at, updated_at,
              resolved_at, closed_at, duplicate_of_id, merged_at
       FROM reports ${where}
       ORDER BY updated_at DESC
       LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length}`,
      queryParams,
    );
    res.json({ reports: rows.map(reportSummary), total: count.rows[0]?.total || 0 });
  } catch (err) {
    console.error("GET /reports:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

async function loadOwnReport(id, userId) {
  const { rows } = await db.query("SELECT * FROM reports WHERE id = $1 AND reporter_id = $2", [id, userId]);
  return rows[0] || null;
}

router.get("/:id", auth, requirePermission("report:read", "report"), async (req, res) => {
  try {
    const report = await loadOwnReport(req.params.id, req.user.id);
    if (!report) return res.status(404).json({ error: "Signalement introuvable." });
    const [messages, events, attachments] = await Promise.all([
      db.query(
        `SELECT rm.id, rm.body, rm.author_side, rm.author_role, rm.created_at,
                COALESCE(u.pseudo, 'Équipe dev') AS author_name
         FROM report_messages rm
         LEFT JOIN users u ON u.id = rm.author_id
         WHERE rm.report_id = $1
         ORDER BY rm.created_at ASC, rm.id ASC`,
        [req.params.id],
      ),
      db.query(
        `SELECT type, from_status, to_status, created_at
         FROM report_events WHERE report_id = $1 ORDER BY created_at ASC, id ASC`,
        [req.params.id],
      ),
      db.query(
        `SELECT id, mime_type, size_bytes, created_at
         FROM report_attachments WHERE report_id = $1 ORDER BY created_at ASC`,
        [req.params.id],
      ),
    ]);
    const opened = openReport(report);
    res.json({
      report: {
        id: opened.id,
        category: opened.category,
        title: opened.title,
        description: opened.description,
        context: opened.context || {},
        status: opened.status,
        created_at: opened.created_at,
        updated_at: opened.updated_at,
        resolved_at: opened.resolved_at,
        closed_at: opened.closed_at,
        merged: Boolean(opened.duplicate_of_id),
        merged_at: opened.merged_at,
        can_reply: opened.status !== "closed",
      },
      messages: openMessages(messages.rows).map(messageDto),
      events: events.rows,
      attachments: attachments.rows,
    });
  } catch (err) {
    console.error("GET /reports/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post(
  "/:id/messages",
  auth,
  requirePermission("report:read", "report"),
  validate({ body: messageBody }),
  messageLimiter,
  async (req, res) => {
    let client;
    try {
      client = await db.pool.connect();
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT id, reporter_id, status, duplicate_of_id FROM reports WHERE id = $1 AND reporter_id = $2 FOR UPDATE",
        [req.params.id, req.user.id],
      );
      const report = rows[0];
      if (!report) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Signalement introuvable." });
      }
      if (report.status === "closed") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Ce signalement est clôturé." });
      }
      const { rows: created } = await client.query(
        `INSERT INTO report_messages (report_id, author_id, author_side, author_role, body)
         VALUES ($1, $2, 'reporter', $3, $4)
         RETURNING id, body, author_side, author_role, created_at`,
        [report.id, req.user.id, req.user.role, encrypt(req.body.body)],
      );
      const updatedIds = [report.id, report.duplicate_of_id].filter(Boolean);
      await client.query("UPDATE reports SET updated_at = NOW() WHERE id = ANY($1::uuid[])", [updatedIds]);
      await client.query("COMMIT");
      const io = req.app.get("io");
      await notifyDevelopers(io, {
        title: "Nouveau message sur un signalement",
        body: "Un reporter a répondu dans son fil.",
        type: "report_reply",
        reportId: report.duplicate_of_id || report.id,
        kind: "message",
      }).catch(() => {});
      res.status(201).json({
        message: messageDto({
          ...created[0],
          body: req.body.body,
          author_name: req.user.pseudo || "Vous",
        }),
      });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("POST /reports/:id/messages:", err.message);
      res.status(500).json({ error: "Erreur serveur." });
    } finally {
      client?.release();
    }
  },
);

module.exports = router;
