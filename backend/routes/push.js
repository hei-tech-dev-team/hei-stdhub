const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, uuid } = require("../middleware/validate");
const { encrypt, decrypt, lookup } = require("../services/crypto");
const router = express.Router();

const subscriptionBody = {
  subscription: z.object(
    {
      endpoint: str(2048, "Subscription requise."),
      keys: z.object({ auth: str(255).optional(), p256dh: str(255).optional() }).optional(),
    },
    { error: "Subscription requise." },
  ),
};

// Subscribe to push notifications
router.post("/subscribe", auth, requirePermission("push:subscribe", "push"), validate({ body: subscriptionBody }), async (req, res) => {
  const { subscription } = req.body;

  try {
    // A browser belongs to the member signed in on it, never to the previous one too.
    await db.query(
      `WITH moved AS (DELETE FROM push_subscriptions WHERE endpoint_lookup = $3 AND user_id <> $1)
       INSERT INTO push_subscriptions (user_id, endpoint, endpoint_lookup, auth_key, p256dh_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, endpoint_lookup) DO NOTHING`,
      [
        req.user.id,
        encrypt(subscription.endpoint),
        lookup(subscription.endpoint),
        encrypt(subscription.keys?.auth || ""),
        encrypt(subscription.keys?.p256dh || ""),
      ],
    );
    res.status(201).json({ subscribed: true });
  } catch (err) {
    console.error("Erreur push/subscribe:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Unsubscribe
router.delete("/subscribe", auth, requirePermission("push:unsubscribe", "push"), validate({ body: { endpoint: str(2048, "Endpoint requis.") } }), async (req, res) => {
  const { endpoint } = req.body;

  try {
    await db.query(
      `DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint_lookup=$2`,
      [req.user.id, lookup(endpoint)],
    );
    res.json({ unsubscribed: true });
  } catch (err) {
    console.error("Erreur push/unsubscribe:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Get missed push notifications for the current user
router.get("/notifications", auth, requirePermission("push:notifications:list", "push"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, type, title, body, data, is_read, created_at
       FROM push_notifications
       WHERE user_id=$1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id],
    );
    res.json(rows.map((row) => ({
      ...row,
      title: decrypt(row.title),
      body: decrypt(row.body),
      data: JSON.parse(decrypt(row.data) || "{}"),
    })));
  } catch (err) {
    console.error("Error fetching notifications:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Mark notifications as read
router.patch("/notifications/read", auth, requirePermission("push:notifications:markRead", "push"), validate({ body: { ids: z.array(uuid(), { error: "IDs requis." }).min(1, "IDs requis.") } }), async (req, res) => {
  const { ids } = req.body;
  try {
    await db.query(
      `UPDATE push_notifications SET is_read=TRUE
       WHERE id = ANY($1::uuid[]) AND user_id=$2`,
      [ids, req.user.id],
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Error marking notifications as read:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Get unread notification count
router.get("/notifications/unread-count", auth, requirePermission("push:notifications:unreadCount", "push"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS count FROM push_notifications
       WHERE user_id=$1 AND is_read=FALSE`,
      [req.user.id],
    );
    res.json({ count: rows[0]?.count || 0 });
  } catch (err) {
    console.error("Error counting unread notifications:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
