const express = require("express");
const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const maxLength = require("../middleware/maxLength");
const { encrypt, decrypt } = require("../services/crypto");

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
  FROM suggestions s JOIN users u ON s.student_id = u.id`;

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
      `INSERT INTO suggestions (student_id, titre, contenu, anonyme)
       VALUES ($1, $2, $3, $4) RETURNING ${SUGGESTION_FIELDS}`,
      [req.user.id, encrypt(titre.trim()), encrypt(contenu.trim()), anonyme === true],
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

router.post("/confirm", auth, requirePermission("suggestion:confirm", "suggestion"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `${SELECT_WITH_AUTHOR}
       WHERE s.statut != 'recu' AND s.archived_at IS NULL
       ORDER BY s.statut, s.created_at`,
    );
    const suggestions = rows.map(open);

    if (suggestions.length === 0)
      return res
        .status(400)
        .json({ error: "Aucune suggestion traitée à confirmer." });

    const date = new Date().toLocaleDateString("fr-FR");
    const acceptes = suggestions.filter((s) => s.statut === "accepte");
    const aDiscuter = suggestions.filter((s) => s.statut === "a_discuter");
    const refuses = suggestions.filter((s) => s.statut === "refuse");

    let chatMsg = `*Retour du BDE — ${date}*\n\n`;
    if (acceptes.length > 0) {
      chatMsg += `Suggestions acceptées (${acceptes.length}) :\n`;
      acceptes.forEach((s) => {
        chatMsg += `• ${s.titre}\n`;
      });
      chatMsg += "\n";
    }
    if (aDiscuter.length > 0) {
      chatMsg += `À approfondir (${aDiscuter.length}) :\n`;
      aDiscuter.forEach((s) => {
        chatMsg += `• ${s.titre}\n`;
      });
      chatMsg += "\n";
    }
    if (refuses.length > 0) {
      chatMsg += `Refusées (${refuses.length}) :\n`;
      refuses.forEach((s) => {
        chatMsg += `• ${s.titre}`;
        if (s.justification) chatMsg += ` — ${s.justification}`;
        chatMsg += "\n";
      });
    }
    chatMsg += "\nLe rapport complet a été téléchargé.";

    await db.query(
      `INSERT INTO messages (sender_id, content, is_global)
       VALUES ($1, $2, true)`,
      [req.user.id, encrypt(chatMsg)],
    );

    await db.query(
      "UPDATE suggestions SET archived_at = NOW() WHERE id = ANY($1::uuid[])",
      [suggestions.map((s) => s.id)],
    );

    res.json({
      suggestions,
      message: "Confirmé, message posté dans le chat global.",
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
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
    res.status(500).json({ error: "Erreur generation PDF." });
  }
});

module.exports = router;
