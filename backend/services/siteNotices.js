const db = require("../db");

// shortcut: per-process cache, another API instance sees a change up to 10 s later; share it when there is one.
const CACHE_MS = 10 * 1000;
let cached = null;
let readAt = 0;

/** `{ announcement, maintenance }`: the message shown to everyone, or null when off. */
async function getNotices() {
  if (cached && Date.now() - readAt < CACHE_MS) return cached;
  const { rows } = await db.query("SELECT name, message FROM site_notices");
  cached = { announcement: null, maintenance: null };
  for (const { name, message } of rows) cached[name] = message;
  readAt = Date.now();
  return cached;
}

/** Shows a notice, or removes it when `message` is null. Open pages are told at once. */
async function setNotice(name, message, io) {
  if (message === null) await db.query("DELETE FROM site_notices WHERE name = $1", [name]);
  else
    await db.query(
      `INSERT INTO site_notices (name, message) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET message = EXCLUDED.message, updated_at = NOW()`,
      [name, message],
    );
  cached = null;
  const notices = await getNotices();
  if (io) {
    io.emit("site:notices", notices);
    if (notices.maintenance)
      for (const socket of io.sockets.sockets.values()) if (!passesMaintenance(socket.user)) socket.disconnect(true);
  }
  return notices;
}

/** Developers keep access: someone has to be able to end the maintenance. */
const passesMaintenance = (user) => user?.role === "developer";

const maintenanceError = (message) => ({ error: message, code: "MAINTENANCE" });

/** For public routes that write; signed-in ones are checked in middleware/auth.js. */
async function closedDuringMaintenance(_req, res, next) {
  try {
    const { maintenance } = await getNotices();
    if (maintenance) return res.status(503).json(maintenanceError(maintenance));
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { getNotices, setNotice, passesMaintenance, maintenanceError, closedDuringMaintenance };
