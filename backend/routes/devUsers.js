const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { uuidParams } = require("../services/ids");
const { openRow, USER_FIELDS } = require("../services/crypto");
const { twoFactorColumn } = require("../services/twoFactor");
const { listSessions, revokeAllForUser, revokeOwnedSession } = require("../services/sessionService");
const { logAdminAction } = require("../services/auditLog");

const router = express.Router();
uuidParams(router, "id", "sid");
const guard = [auth, requirePermission("user:sessions", "user")];

const findMember = async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, ref, nom, prenom, email, pseudo, avatar, role, created_at, suspended_at, deactivated_at, deletion_at, ${twoFactorColumn("users")}
     FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [req.params.id],
  );
  if (!rows.length) res.status(404).json({ error: "Utilisateur introuvable." });
  return openRow(rows[0], USER_FIELDS);
};

router.get("/:id", ...guard, async (req, res) => {
  try {
    const user = await findMember(req, res);
    if (!user) return;
    const sessions = await listSessions(user.id, req.user.sid);
    // Shows where someone connects from: reading it leaves a trace.
    await logAdminAction(req, "user.sessions.view", user.id, { ref: user.ref });
    res.set("Cache-Control", "private, no-store").json({ user, sessions });
  } catch (err) {
    console.error("GET /dev/users/:id:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/:id/sessions", ...guard, requireFreshCode, async (req, res) => {
  try {
    const user = await findMember(req, res);
    if (!user) return;
    const { sessionIds } = await revokeAllForUser(user.id, "forced", req.app.get("io"));
    await logAdminAction(req, "user.sessions.revoke", user.id, { ref: user.ref, count: sessionIds.length });
    res.json({ success: true });
  } catch (err) {
    console.error("DELETE /dev/users/:id/sessions:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/:id/sessions/:sid", ...guard, requireFreshCode, async (req, res) => {
  try {
    const user = await findMember(req, res);
    if (!user) return;
    if (!(await revokeOwnedSession(user.id, req.params.sid, req.app.get("io"))))
      return res.status(404).json({ error: "Session introuvable." });
    await logAdminAction(req, "user.sessions.revoke", user.id, { ref: user.ref, count: 1 });
    res.json({ success: true });
  } catch (err) {
    console.error("DELETE /dev/users/:id/sessions/:sid:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
