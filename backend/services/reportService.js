const db = require("../db");
const { decrypt } = require("./crypto");
const { sendPushToUser } = require("./notificationService");

const CATEGORIES = ["bug", "account_login", "security", "content_not_loading", "other"];
const STATUSES = ["received", "in_progress", "resolved", "closed"];
const PRIORITIES = ["low", "normal", "high", "urgent"];
const STATUS_TRANSITIONS = {
  received: ["in_progress", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["in_progress", "closed"],
  closed: ["in_progress"],
};
const STATUS_LABELS = {
  received: "reçu",
  in_progress: "en cours",
  resolved: "résolu",
  closed: "clôturé",
};

function openReport(row) {
  if (!row) return row;
  return {
    ...row,
    title: row.title ? decrypt(row.title) : null,
    description: decrypt(row.description),
  };
}

function reportSummary(row) {
  const report = openReport(row);
  const description = report.description.replace(/\s+/g, " ").trim();
  return {
    id: report.id,
    category: report.category,
    title: report.title,
    excerpt: description.length > 180 ? `${description.slice(0, 180)}…` : description,
    status: report.status,
    created_at: report.created_at,
    updated_at: report.updated_at,
    resolved_at: report.resolved_at,
    closed_at: report.closed_at,
    duplicate_of_id: report.duplicate_of_id || null,
    merged_at: report.merged_at || null,
  };
}

function openMessages(rows) {
  return rows.map((row) => ({ ...row, body: decrypt(row.body) }));
}

function openNotes(rows) {
  return rows.map((row) => ({ ...row, body: decrypt(row.body) }));
}

async function developerIds() {
  const { rows } = await db.query("SELECT id FROM users WHERE role = 'developer'");
  return rows.map((row) => row.id);
}

function emitToUsers(io, userIds, payload) {
  if (!io) return;
  for (const id of new Set(userIds.filter(Boolean))) {
    io.to(`user:${id}`).emit("report:updated", payload);
  }
}

async function emitToDevelopers(io, payload) {
  emitToUsers(io, await developerIds(), payload);
}

async function notifyDevelopers(io, { title, body, type, reportId, kind }) {
  const ids = await developerIds();
  await Promise.all(
    ids.map((id) =>
      sendPushToUser(id, {
        title,
        body,
        tag: `report-${reportId}`,
        url: `/dev/reports/${reportId}`,
        type,
      }).catch(() => {}),
    ),
  );
  emitToUsers(io, ids, { reportId, kind });
}

async function notifyReporters(io, targets, { title, body, type, kind }) {
  const unique = new Map();
  for (const target of targets) {
    if (target.reporter_id && target.reporter_id !== target.actorId) {
      unique.set(target.reporter_id, target.id);
    }
  }
  await Promise.all(
    [...unique.entries()].map(([userId, reportId]) =>
      sendPushToUser(userId, {
        title,
        body,
        tag: `report-${reportId}`,
        url: `/reports/${reportId}`,
        type,
      }).catch(() => {}),
    ),
  );
  if (io) {
    for (const [userId, reportId] of unique) {
      io.to(`user:${userId}`).emit("report:updated", { reportId, kind });
    }
  }
  return unique;
}

function allowedTransition(from, to) {
  return from === to || (STATUS_TRANSITIONS[from] || []).includes(to);
}

module.exports = {
  CATEGORIES,
  STATUSES,
  PRIORITIES,
  STATUS_LABELS,
  STATUS_TRANSITIONS,
  openReport,
  reportSummary,
  openMessages,
  openNotes,
  developerIds,
  emitToUsers,
  emitToDevelopers,
  notifyDevelopers,
  notifyReporters,
  allowedTransition,
};
