const db = require("../db");
const webpush = require("web-push");
const { encrypt, decrypt, lookup } = require("./crypto");

// Subscriptions are stored encrypted; endpoint_lookup finds one by endpoint.
const openSubscription = (row) => ({
  endpoint: decrypt(row.endpoint),
  auth: decrypt(row.auth),
  p256dh: decrypt(row.p256dh),
  endpoint_lookup: row.endpoint_lookup,
});

const CONCURRENCY_LIMIT = 10;

async function* batchItems(arr, size) {
  for (let i = 0; i < arr.length; i += size) {
    yield arr.slice(i, i + size);
  }
}

async function iteratorToArray(iter) {
  const arr = [];
  for await (const item of iter) {
    arr.push(item);
  }
  return arr;
}

function pushWithTimeout(subscription, payload, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("webpush timeout"));
    }, ms);
    webpush
      .sendNotification(subscription, payload)
      .then((r) => { clearTimeout(timer); resolve(r); })
      .catch((e) => { clearTimeout(timer); reject(e); });
  });
}

async function sendPushWithConcurrency(subscriptions, payload) {
  const results = [];
  for (const chunk of await iteratorToArray(batchItems(subscriptions, CONCURRENCY_LIMIT))) {
    const batchResults = await Promise.allSettled(
      chunk.map((sub) =>
        pushWithTimeout(
          { endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } },
          payload,
        ).catch(async (err) => {
          if (err.statusCode === 410 || err.statusCode === 404) {
            await db.query(`DELETE FROM push_subscriptions WHERE endpoint_lookup=$1`, [lookup(sub.endpoint)]);
          }
        }),
      ),
    );
    results.push(...batchResults);
  }
  return results;
}

async function saveNotification(userId, type, title, body, data = {}) {
  try {
    await db.query(
      `INSERT INTO push_notifications (user_id, type, title, body, data)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, type, encrypt(title), encrypt(body || ""), encrypt(JSON.stringify(data))],
    );
  } catch (err) {
    console.error("Failed to save notification:", err.message);
  }
}

async function saveNotificationsBatch(users, type, title, body, data) {
  if (!users.length) return;
  try {
    const params = [];
    const values = [];
    let idx = 1;
    for (const uid of users) {
      values.push(`($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4})`);
      params.push(uid, type, encrypt(title), encrypt(body || ""), encrypt(JSON.stringify(data)));
      idx += 5;
    }
    await db.query(
      `INSERT INTO push_notifications (user_id, type, title, body, data) VALUES ${values.join(", ")}`,
      params,
    );
  } catch (err) {
    console.error("Failed to save notifications batch:", err.message);
  }
}

/** Tells every admin and developer, in the app: privileged access (#131), member reports (#161). */
async function alertPrivileged(title, body, url = "/profile") {
  const { rows } = await db.query("SELECT id FROM users WHERE role IN ('admin', 'developer')");
  await saveNotificationsBatch(rows.map((r) => r.id), "security", title, body, { title, body, url });
}

async function sendPushToUser(userId, { title, body, tag, url, type }) {
  const data = { title, body, tag, url, icon: "/logo.png" };
  await saveNotification(userId, type || "general", title, body, data);

  try {
    const { rows } = await db.query(
      `SELECT endpoint, endpoint_lookup, auth_key AS "auth", p256dh_key AS "p256dh"
       FROM push_subscriptions WHERE user_id=$1`,
      [userId],
    );
    if (!rows.length) return;
    const payload = JSON.stringify(data);
    await sendPushWithConcurrency(rows.map(openSubscription), payload);
  } catch (err) {
    console.error("sendPushToUser error:", err.message);
  }
}

async function sendPushToAll({ title, body, tag, url, type }) {
  const data = { title, body, tag, url, icon: "/logo.png" };
  const notifType = type || "general";
  try {
    const { rows: userIds } = await db.query("SELECT id FROM users WHERE deleted_at IS NULL");
    await saveNotificationsBatch(userIds.map(r => r.id), notifType, title, body, data);
  } catch (err) {
    console.error("sendPushToAll save error:", err.message);
  }

  try {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (endpoint_lookup) endpoint, endpoint_lookup, auth_key AS "auth", p256dh_key AS "p256dh"
       FROM push_subscriptions`,
    );
    if (!rows.length) return;
    const payload = JSON.stringify(data);
    await sendPushWithConcurrency(rows.map(openSubscription), payload);
  } catch (err) {
    console.error("sendPushToAll push error:", err.message);
  }
}

module.exports = { alertPrivileged, sendPushToUser, sendPushToAll, sendPushWithConcurrency, saveNotification };
