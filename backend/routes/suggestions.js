const express = require("express");
const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const maxLength = require("../middleware/maxLength");
const { encrypt, decrypt, openRow, USER_FIELDS } = require("../services/crypto");
const { logAdminAction } = require("../services/auditLog");
const { sendPushToAll } = require("../services/notificationService");

// Explicit list: student_id must never reach the BDE, and nothing that could
// identify the author of an anonymous suggestion either.
const SUGGESTION_FIELDS = "id, titre, contenu, anonyme, statut, justification, created_at, updated_at";
const AUTHOR_FIELDS = `
  CASE WHEN s.anonyme THEN NULL ELSE u.nom END AS nom,
  CASE WHEN s.anonyme THEN NULL ELSE u.prenom END AS prenom,
  CASE WHEN s.anonyme THEN NULL ELSE u.email END AS email,
  CASE WHEN s.anonyme THEN '' ELSE u.ref END AS ref,
  CASE WHEN s.anonyme THEN NULL ELSE u.role::text END AS auteur_role`;
const SELECT_WITH_AUTHOR = `SELECT ${SUGGESTION_FIELDS.split(", ").map((f) => `s.${f}`).join(", ")}, ${AUTHOR_FIELDS}
  FROM suggestions s LEFT JOIN users u ON s.student_id = u.id`;

// Text and author identity are encrypted at rest; anonymous ones stay blank.
const open = (row) => ({
  ...row,
  titre: decrypt(row.titre),
  contenu: decrypt(row.contenu),
  justification: decrypt(row.justification),
  ...("nom" in row && {
    nom: row.anonyme ? "Anonyme" : decrypt(row.nom),
    prenom: row.anonyme ? "" : decrypt(row.prenom),
    email: row.anonyme ? "" : decrypt(row.email),
  }),
});


router.post("/", auth, requirePermission("suggestion:create", "suggestion"), maxLength({ titre: 255, contenu: 5000 }), async (req, res) => {
  const { titre, contenu, anonyme } = req.body;
  if (!titre?.trim() || !contenu?.trim())
    return res.status(400).json({ error: "Titre et contenu requis." });

  try {
    const { rows } = await db.query(
      `INSERT INTO suggestions (student_id, anonymous_author, titre, contenu, anonyme)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${SUGGESTION_FIELDS}`,
      anonyme === true
        ? [null, encrypt(req.user.id), encrypt(titre.trim()), encrypt(contenu.trim()), true]
        : [req.user.id, null, encrypt(titre.trim()), encrypt(contenu.trim()), false],
    );
    res.status(201).json(open(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/", auth, requirePermission("suggestion:read", "suggestion"), async (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    const pageLimit = Math.min(parseInt(limit) || 50, 200);
    const pageOffset = Math.max(parseInt(offset) || 0, 0);

    const [dataResult, countResult] = await Promise.all([
      db.query(
        `${SELECT_WITH_AUTHOR}
         WHERE s.archived_at IS NULL
         ORDER BY s.created_at DESC
         LIMIT $1 OFFSET $2`,
        [pageLimit, pageOffset],
      ),
      db.query("SELECT COUNT(*) FROM suggestions WHERE archived_at IS NULL"),
    ]);
    res.json({
      suggestions: dataResult.rows.map(open),
      total: parseInt(countResult.rows[0]?.count || 0),
      limit: pageLimit,
      offset: pageOffset,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/:id", auth, requirePermission("suggestion:review", "suggestion"), maxLength({ justification: 2000 }), async (req, res) => {
  const { statut, justification } = req.body;
  const validStatuts = ["recu", "accepte", "a_discuter", "refuse"];
  if (!validStatuts.includes(statut))
    return res.status(400).json({ error: "Statut invalide." });
  if (statut === "refuse" && !justification?.trim())
    return res
      .status(400)
      .json({ error: "Justification requise pour un refus." });

  try {
    const { rows } = await db.query(
      `UPDATE suggestions SET statut=$1, justification=$2, updated_at=NOW()
       WHERE id=$3 AND archived_at IS NULL RETURNING ${SUGGESTION_FIELDS}`,
      [statut, encrypt(justification || null), req.params.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Suggestion introuvable." });
    res.json(open(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Abuse only: a developer can reveal an anonymous author, with a reason and never without a trace.
router.post("/:id/author", auth, requirePermission("suggestion:author", "suggestion"), maxLength({ reason: 500 }), async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason) return res.status(400).json({ error: "Motif requis." });

  try {
    const { rows } = await db.query(
      "SELECT anonymous_author FROM suggestions WHERE id = $1 AND anonyme",
      [req.params.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Suggestion anonyme introuvable." });

    if (!(await logAdminAction(req, "suggestion.author.reveal", req.params.id, { reason })))
      return res.status(500).json({ error: "Erreur serveur." });

    const { rows: users } = await db.query(
      "SELECT id, ref, nom, prenom, email FROM users WHERE id = $1",
      [decrypt(rows[0].anonymous_author)],
    );
    if (!users.length) return res.status(404).json({ error: "Ce compte n'existe plus." });
    res.json(openRow(users[0], USER_FIELDS));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const SUMMARY_SECTIONS = [
  ["accepte", "Suggestions acceptées"],
  ["a_discuter", "À approfondir"],
  ["refuse", "Refusées"],
];

const buildSummary = (suggestions) =>
  SUMMARY_SECTIONS.map(([statut, label]) => {
    const items = suggestions.filter((s) => s.statut === statut);
    if (!items.length) return null;
    const lines = items.map((s) => `• ${s.titre}${statut === "refuse" && s.justification ? ` — ${s.justification}` : ""}`);
    return `${label} (${items.length}) :\n${lines.join("\n")}`;
  })
    .filter(Boolean)
    .join("\n\n");

router.post("/confirm", auth, requirePermission("suggestion:confirm", "suggestion"), async (req, res) => {
  let client;
  try {
    client = await db.pool.connect();
    await client.query("BEGIN");
    // Locked, so two members confirming together cannot publish the summary twice.
    const { rows } = await client.query(
      `${SELECT_WITH_AUTHOR}
       WHERE s.statut != 'recu' AND s.archived_at IS NULL
       ORDER BY s.statut, s.created_at
       FOR UPDATE OF s`,
    );
    const suggestions = rows.map(open);

    if (suggestions.length === 0) {
      await client.query("ROLLBACK");
      return res
        .status(400)
        .json({ error: "Aucune suggestion traitée à confirmer." });
    }

    const title = `Retour du BDE — ${new Date().toLocaleDateString("fr-FR")}`;
    const { rows: posts } = await client.query(
      `INSERT INTO posts (type, title, content, as_bde)
       VALUES ('announcement', $1, $2, TRUE) RETURNING id`,
      [title, buildSummary(suggestions)],
    );
    await client.query(
      "UPDATE suggestions SET archived_at = NOW() WHERE id = ANY($1::uuid[])",
      [suggestions.map((s) => s.id)],
    );
    await client.query("COMMIT");

    // The announcement is signed "BDE": the audit log keeps who published it.
    await logAdminAction(req, "suggestion.confirm", posts[0].id, { count: suggestions.length });
    sendPushToAll({
      title: "HEI STDhub - Annonces",
      body: `BDE: ${title}`,
      tag: `global-${posts[0].id}`,
      url: "/",
      type: "announcement",
    }).catch((err) => console.error("sendPushToAll error (suggestions):", err?.message));

    res.json({
      suggestions,
      message: "Confirmé, annonce du BDE publiée.",
    });
  } catch (err) {
    await client?.query("ROLLBACK").catch(() => {});
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  } finally {
    client?.release();
  }
});

router.post("/report", auth, requirePermission("suggestion:report", "suggestion"), async (req, res) => {
  const { suggestions } = req.body;
  if (!Array.isArray(suggestions) || suggestions.length === 0)
    return res.status(400).json({ error: "Suggestions requises." });

  try {
    const { generateSuggestionReport } = require("../services/suggestionPdf");
    const doc = generateSuggestionReport(suggestions);
    const buf = Buffer.from(doc.output("arraybuffer"));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="BDE_Rapport.pdf"`,
    );
    res.send(buf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur de génération du PDF." });
  }
});

module.exports = router;
