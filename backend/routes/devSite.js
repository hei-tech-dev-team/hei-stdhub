const express = require("express");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, z, text } = require("../middleware/validate");
const { setNotice } = require("../services/siteNotices");
const { logAdminAction } = require("../services/auditLog");
const { LIMITS } = require("../../shared/limits");

const router = express.Router();
const guard = [auth, requirePermission("site:manage", "site")];
const params = { name: z.enum(["announcement", "maintenance"], { error: "Réglage inconnu." }) };

router.put("/:name", ...guard, validate({ params, body: { message: text(LIMITS.siteNotice, "Message requis.") } }), requireFreshCode, async (req, res) => {
  try {
    const notices = await setNotice(req.params.name, req.body.message, req.app.get("io"));
    await logAdminAction(req, "site.notice.set", null, { name: req.params.name, message: req.body.message });
    res.json(notices);
  } catch (err) {
    console.error("PUT /dev/site/:name:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/:name", ...guard, validate({ params }), requireFreshCode, async (req, res) => {
  try {
    const notices = await setNotice(req.params.name, null, req.app.get("io"));
    await logAdminAction(req, "site.notice.clear", null, { name: req.params.name });
    res.json(notices);
  } catch (err) {
    console.error("DELETE /dev/site/:name:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
