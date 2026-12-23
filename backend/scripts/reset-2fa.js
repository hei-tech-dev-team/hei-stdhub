#!/usr/bin/env node
// Removes the second factor of an account whose owner lost both their phone and
// their recovery codes (#181). They sign in with their password, then enroll again.
//
//   npm run reset-2fa -- --ref ADMIN001
const path = require("path");
const { parseArgs } = require("util");
require("dotenv").config({ path: path.resolve(__dirname, "..", "..", ".env"), quiet: true });

async function main() {
  const { values } = parseArgs({ options: { ref: { type: "string" } } });
  if (!values.ref?.trim()) throw new Error("Missing --ref");
  const ref = values.ref.trim().toUpperCase();

  const db = require("../db");
  const { disable } = require("../services/twoFactor");
  const { revokeUserSessions } = require("../services/sessionService");
  const { logAdminAction } = require("../services/auditLog");
  const { alertPrivileged } = require("../services/notificationService");

  const { rows } = await db.query("SELECT id FROM users WHERE ref = $1", [ref]);
  if (!rows[0]) throw new Error(`No account ${ref}`);
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    if (!(await disable(client, rows[0].id))) throw new Error(`${ref} has no second factor`);
    await revokeUserSessions(rows[0].id, "2fa_reset", { client });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await logAdminAction({}, "auth.2fa.reset", rows[0].id, { source: "script" });
  await alertPrivileged("Double authentification réinitialisée", `La double authentification de ${ref} a été retirée depuis le serveur.`);
  console.log(`Second factor of ${ref} removed, sessions closed.`);
}

// process.exit closes the pool that db/index.js opened on require.
main().then(() => process.exit(0), (err) => {
  console.error(`reset-2fa: ${err.message}`);
  process.exit(1);
});
