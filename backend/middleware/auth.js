const { verifyAccessToken } = require("../services/tokenAuth");

const PASSWORD_CHANGE_ROUTES = new Set(["GET /api/auth/me", "PATCH /api/auth/password", "POST /api/auth/logout-all"]);

module.exports = async function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer "))
    return res.status(401).json({ error: "Token manquant." });

  try {
    const user = await verifyAccessToken(header.split(" ")[1]);
    if (!user) return res.status(401).json({ error: "Token invalide." });
    req.user = user;
    // A one-time password only unlocks changing it (#128).
    if (user.must_change_password && !PASSWORD_CHANGE_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`))
      return res.status(403).json({
        error: "Vous devez changer votre mot de passe temporaire.",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
    next();
  } catch (err) {
    console.error("[auth] token verification failed:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
};
