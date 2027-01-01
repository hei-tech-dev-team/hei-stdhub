const crypto = require("crypto");
const cron = require("node-cron");
const db = require("../db");
const { sealUser } = require("./crypto");
const { revokeUserSessions } = require("./sessionService");
const { logAdminAction } = require("./auditLog");
const storage = require("./storage");

const DELETION_DELAY_DAYS = 30;

// Everything personal that no other member needs.
const OWN_ROWS = [
  "DELETE FROM sessions WHERE user_id = $1",
  "DELETE FROM password_reset_tokens WHERE user_id = $1",
  "DELETE FROM recovery_codes WHERE user_id = $1",
  "DELETE FROM user_two_factor WHERE user_id = $1",
  "DELETE FROM push_subscriptions WHERE user_id = $1",
  "DELETE FROM push_notifications WHERE user_id = $1",
  "DELETE FROM post_reactions WHERE user_id = $1",
  "DELETE FROM message_reactions WHERE user_id = $1",
  "DELETE FROM global_chat_read WHERE user_id = $1",
  "DELETE FROM chat_favorites WHERE $1 IN (user_id, contact_id)",
  "DELETE FROM user_blocks WHERE $1 IN (blocker_id, blocked_id)",
  "DELETE FROM pings WHERE $1 IN (sender_id, receiver_id)",
  "DELETE FROM suggestions WHERE student_id = $1",
  "DELETE FROM reports WHERE reporter_id = $1",
  "DELETE FROM report_attachments WHERE uploader_id = $1",
  "DELETE FROM content_reports WHERE $1 IN (reporter_id, author_id)",
];

/**
 * Erases a member for good (#183). The row stays, emptied: private messages need both ends, and
 * messages, posts and supports then read "Compte supprimé". With `dueOnly`, does nothing unless
 * the delay is over, checked under lock so that a cancellation always wins. False when skipped.
 */
async function eraseAccount(userId, { dueOnly = false } = {}) {
  const client = await db.pool.connect();
  let avatar;
  let captures;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT avatar FROM users
       WHERE id = $1 AND deleted_at IS NULL AND (NOT $2::boolean OR deletion_at <= NOW())
       FOR UPDATE`,
      [userId, dueOnly],
    );
    if (!rows.length) {
      await client.query("ROLLBACK");
      return false;
    }
    avatar = rows[0].avatar;
    ({ rows: captures } = await client.query(
      `SELECT storage_key, resource_type FROM report_attachments
       WHERE uploader_id = $1 OR report_id IN (SELECT id FROM reports WHERE reporter_id = $1)`,
      [userId],
    ));
    await revokeUserSessions(userId, "deleted", { client });
    for (const sql of OWN_ROWS) await client.query(sql, [userId]);

    const nobody = sealUser({ nom: "Compte", prenom: "supprimé", email: `${crypto.randomUUID()}@deleted.invalid` });
    await client.query(
      `UPDATE users
       SET ref = $2, nom = $3, prenom = $4, email = $5, email_lookup = $6, pseudo = $7,
           password = '!', role = 'student', avatar = NULL, ues = '{}', must_change_password = FALSE,
           suspended_at = NULL, deactivated_at = COALESCE(deactivated_at, NOW()), deletion_at = NULL,
           deleted_at = NOW()
       WHERE id = $1`,
      [
        userId,
        `SUPPR${crypto.randomBytes(6).toString("hex")}`,
        nobody.nom,
        nobody.prenom,
        nobody.email,
        nobody.email_lookup,
        `Compte supprimé ${crypto.randomBytes(3).toString("hex")}`,
      ],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  // After the commit: a file cannot be brought back by a rollback.
  await storage.removeAvatar(avatar);
  await Promise.all(captures.map((c) => storage.removePrivateFile(c.storage_key, c.resource_type)));
  return true;
}

/** Erases every account whose delay is over. One failure does not stop the others. */
async function eraseDueAccounts() {
  let erased = 0;
  try {
    const { rows } = await db.query("SELECT id FROM users WHERE deletion_at <= NOW() AND deleted_at IS NULL");
    for (const { id } of rows) {
      try {
        if (!(await eraseAccount(id, { dueOnly: true }))) continue;
        erased += 1;
        await logAdminAction({}, "account.erased", id);
      } catch (err) {
        console.error("[deletion] account not erased:", err.message);
      }
    }
  } catch (err) {
    console.error("[deletion] job failed:", err.message);
  }
  return erased;
}

function startAccountDeletionJob() {
  cron.schedule("45 3 * * *", () => eraseDueAccounts());
  console.log("Account deletion job scheduled to run daily at 3:45 AM.");
}

module.exports = { DELETION_DELAY_DAYS, eraseAccount, eraseDueAccounts, startAccountDeletionJob };
