const cron = require("node-cron");
const db = require("../db");
const { purgeExpiredRateLimits } = require("./rateLimit");
const { removePrivateFile } = require("./storage");

const MAX_GLOBAL_MESSAGE = 1000;
const MAX_AGE_DAYS = 30;

async function purgeGlobalMessages(io = null) {
    try {
        const { rows } = await db.query(
            `DELETE FROM messages
            WHERE is_global = TRUE
            AND (
                created_at < NOW() - INTERVAL '${MAX_AGE_DAYS} days'
                OR id NOT IN (
                    SELECT id FROM messages
                    WHERE is_global = TRUE
                    ORDER BY created_at DESC
                    LIMIT $1
                )
            )
            RETURNING id`,
            [MAX_GLOBAL_MESSAGE],
        );

        if (rows.length > 0) {
            console.log(`Purged ${rows.length} global messages.`);
            if (io) {
                io.emit("messages:purged", { ids: rows.map((r) => r.id) });
            }
        }
    } catch (err) {
        console.error("[purge] Error purging global messages:", err.message);
    }
}

const NOTIFICATION_RETENTION_DAYS = 90;

async function purgeOldNotifications() {
    try {
        const { rowCount } = await db.query(
            `DELETE FROM push_notifications
             WHERE created_at < NOW() - INTERVAL '${NOTIFICATION_RETENTION_DAYS} days'`,
        );
        if (rowCount > 0) console.log(`Purged ${rowCount} old notifications.`);
    } catch (err) {
        console.error("[purge] Error purging notifications:", err.message);
    }
}

async function purgeExpiredReportDrafts() {
    try {
        const { rows } = await db.query(
            `DELETE FROM report_attachments
             WHERE report_id IS NULL AND expires_at IS NOT NULL AND expires_at < NOW()
             RETURNING storage_key, resource_type`,
        );
        await Promise.all(rows.map((row) => removePrivateFile(row.storage_key, row.resource_type)));
        if (rows.length > 0) console.log(`Purged ${rows.length} expired report drafts.`);
    } catch (err) {
        console.error("[purge] Error purging report drafts:", err.message);
    }
}

function startMessagePurgeJob(io) {
    cron.schedule("0 3 * * *", () => {
        purgeGlobalMessages(io);
        purgeOldNotifications();
        purgeExpiredReportDrafts();
        purgeExpiredRateLimits().catch((err) => console.error("[purge] rate limits:", err.message));
    });
    console.log("Message purge job scheduled to run daily at 3:00 AM.");
}

module.exports = {
    startMessagePurgeJob,
    purgeGlobalMessages,
    purgeOldNotifications,
    purgeExpiredReportDrafts,
};