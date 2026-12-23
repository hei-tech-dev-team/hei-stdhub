const FRESH_MS = 5 * 60 * 1000;

/**
 * For sensitive actions (#131): the session must have proved its second factor
 * in the last 5 minutes, so a stolen session is not enough. 403 and not 401: the
 * session is still valid, and a 401 would make the site refresh it.
 */
module.exports = function requireFreshCode(req, res, next) {
  const provedAt = req.user.two_factor_at;
  if (provedAt && Date.now() - new Date(provedAt).getTime() < FRESH_MS) return next();
  return res.status(403).json({
    error: "Confirmez cette action avec un code de votre application.",
    code: "STEP_UP_REQUIRED",
  });
};
