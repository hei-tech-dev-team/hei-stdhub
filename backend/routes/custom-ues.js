const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const maxLength = require("../middleware/maxLength");

const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");

// GET all custom UEs (members only)
router.get("/", auth, requirePermission("customUe:read", "customUe"), async (req, res) => {
  try {
    const { rows } = await db.query(
      "SELECT * FROM custom_ues ORDER BY ue ASC"
    );
    res.json(rows);
  } catch (err) {
    console.error("ERREUR GET /custom-ues:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// POST create a custom UE
router.post("/", auth, requirePermission("customUe:create", "customUe"), maxLength({ ue: 30 }), async (req, res) => {
  const { ue } = req.body;
  if (typeof ue !== "string" || !ue.trim())
    return res.status(400).json({ error: "UE requise." });

  try {
    const { rows } = await db.query(
      `INSERT INTO custom_ues (ue, created_by)
       VALUES ($1, $2)
       ON CONFLICT (ue) DO NOTHING
       RETURNING *`,
      [ue.trim().toUpperCase(), req.user.id]
    );
    if (rows.length === 0)
      return res.status(409).json({ error: "Cette UE existe déjà." });
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("ERREUR POST /custom-ues:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// DELETE a custom UE
router.delete("/:id", auth, requirePermission("customUe:delete", "customUe"), async (req, res) => {
  try {
    const getUe = await db.query("SELECT ue FROM custom_ues WHERE id = $1", [req.params.id]);
    
    if (getUe.rows.length === 0) {
      return res.status(404).json({ error: "UE non trouvée." });
    }

    const ueCode = getUe.rows[0].ue;

    await db.query("DELETE FROM custom_ues WHERE id = $1", [req.params.id]);

    await db.query(
      "UPDATE users SET ues = array_remove(ues, $1) WHERE $1 = ANY(ues)",
      [ueCode]
    );

    res.json({ message: "UE supprimée et retirée des enseignants.", deletedUe: ueCode });
  } catch (err) {
    console.error("Erreur suppression UE:", err);
    res.status(500).json({ error: "Erreur lors de la suppression de l'UE." });
  }
});

module.exports = router;
