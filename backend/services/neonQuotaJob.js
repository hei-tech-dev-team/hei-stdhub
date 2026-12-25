const cron = require("node-cron");
const db = require("../db");
const { sendPushToUser } = require("./notificationService");

// Neon Free, per project and per month. Past either one, Neon stops the
// database until the next period (docs/FOR_OPS.md, "Neon quota").
const COMPUTE_SECONDS = 100 * 3600;
const TRANSFER_BYTES = 5e9;
const ALERT_PERCENT = 80;

/** Share of the month's quota already used, in percent. Null when not configured. */
async function neonUsage() {
  const { NEON_API_KEY, NEON_PROJECT_ID } = process.env;
  if (!NEON_API_KEY || !NEON_PROJECT_ID) return null;
  const res = await fetch(`https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}`, {
    headers: { Authorization: `Bearer ${NEON_API_KEY}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Neon API answered ${res.status}`);
  const { project } = await res.json();
  const compute = Math.floor((project.compute_time_seconds / COMPUTE_SECONDS) * 100);
  const transfer = Math.floor((project.data_transfer_bytes / TRANSFER_BYTES) * 100);
  if (Number.isNaN(compute + transfer)) throw new Error("Neon API answered without usage figures");
  return { compute, transfer };
}

/** Warns every admin once a day while the month's usage is at 80% or more. */
async function checkNeonQuota() {
  try {
    const usage = await neonUsage();
    if (!usage) return;
    const { compute, transfer } = usage;
    if (Math.max(compute, transfer) < ALERT_PERCENT) return;

    console.warn(`[neon] monthly quota: compute ${compute}%, transfer ${transfer}%`);
    const { rows } = await db.query("SELECT id FROM users WHERE role = 'admin'");
    await Promise.all(
      rows.map(({ id }) =>
        sendPushToUser(id, {
          title: "Quota de la base de données",
          body: `Ce mois-ci : calcul ${compute} %, transfert ${transfer} %. À 100 %, la base s'arrête.`,
          tag: "neon-quota",
          url: "/admin",
          type: "quota",
        }),
      ),
    );
  } catch (err) {
    console.error("[neon] quota check failed:", err.message);
  }
}

function startNeonQuotaJob() {
  if (!process.env.NEON_API_KEY || !process.env.NEON_PROJECT_ID) {
    console.log("Neon quota check disabled: NEON_API_KEY or NEON_PROJECT_ID is not set.");
    return;
  }
  cron.schedule("0 9 * * *", checkNeonQuota);
  console.log("Neon quota check scheduled to run daily at 9:00 AM.");
}

module.exports = { neonUsage, startNeonQuotaJob, checkNeonQuota };
