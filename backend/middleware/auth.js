const { verifyAccessToken } = require("../services/tokenAuth");
const { logAdminAction } = require("../services/auditLog");
const { getNotices, passesMaintenance, maintenanceError } = require("../services/siteNotices");

const PASSWORD_CHANGE_ROUTES = new Set(["GET /api/auth/me", "PATCH /api/auth/password", "POST /api/auth/logout-all"]);

// An account waiting to be erased can only be brought back (#183).
// Also the only ones open to members during maintenance.
const PENDING_DELETION_ROUTES = new Set(["GET /api/auth/me", "POST /api/auth/logout-all", "POST /api/account/deletion/cancel"]);

module.exports = async function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer "))
    return res.status(401).json({ error: "Token manquant." });

  try {
    const user = await verifyAccessToken(header.split(" ")[1]);
    if (!user) return res.status(401).json({ error: "Token invalide." });
    req.user = user;
    // Every change a developer asks for leaves a trace, refused ones included (#131).
    if (user.role === "developer" && req.method !== "GET") {
      const path = req.originalUrl.split("?")[0];
      res.on("finish", () => logAdminAction(req, "dev.request", null, { method: req.method, path, status: res.statusCode }));
    }
    if (!passesMaintenance(user) && !PENDING_DELETION_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`)) {
      const { maintenance } = await getNotices();
      if (maintenance) return res.status(503).json(maintenanceError(maintenance));
    }
    // A one-time password only unlocks changing it (#128).
    if (user.must_change_password && !PASSWORD_CHANGE_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`))
      return res.status(403).json({
        error: "Vous devez changer votre mot de passe temporaire.",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
    if (user.deletion_at && !PENDING_DELETION_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`))
      return res.status(403).json({ error: "Votre compte est en attente de suppression.", code: "DELETION_PENDING" });
    next();
  } catch (err) {
    console.error("[auth] token verification failed:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
};
