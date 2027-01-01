const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("../db");
const auth = require("../middleware/auth");
const storage = require("../services/storage");
const { sendPushToUser } = require("../services/notificationService");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, text, uuid, count } = require("../middleware/validate");
const { LIMITS } = require("../../shared/limits");
const { encrypt, decrypt, openRow, openRows } = require("../services/crypto");
const { uuidParams } = require("../services/ids");
const { contactRefusal } = require("../services/blocks");

// Encrypted columns of a message row (content and the quoted reply).
const MESSAGE_FIELDS = ["content", "reply_to_content"];
const router = express.Router();

// ownership context helper for delete on :id (sender only)

const { limiter, byUser } = require("../services/rateLimit");

const reactionsLimiter = limiter({ name: "reactions", windowMs: 60 * 1000, max: 30, keyGenerator: byUser });

const uploadLimiter = limiter({
  name: "chat-upload",
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: byUser,
  message: { error: "Trop de fichiers envoyés, réessayez plus tard." },
});

// Per-user cap on global chat messages (#188): one global message fans out
// to every socket, so a single account must not be able to flood it.
const globalMessageLimiter = limiter({
  name: "global-message",
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: byUser,
  skip: (req) => !req.body?.is_global,
  message: { error: "Trop de messages dans le chat global, ralentissez." },
});

// Per-user cap on direct messages (#136), separate from the global chat budget.
const privateMessageLimiter = limiter({
  name: "private-message",
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: byUser,
  skip: (req) => Boolean(req.body?.is_global),
  message: { error: "Trop de messages envoyés, ralentissez." },
});

// [FILE:name:url:type:size] attachments may only point at our own uploads:
// our Cloudinary cloud over https or this API's /uploads (#139). The frontend
// filters too, but it does not know our cloud name.
const isTrustedAttachmentUrl = (raw) => {
  if (raw.startsWith("/uploads/")) return true;
  const api = process.env.PUBLIC_API_URL;
  if (api && raw.startsWith(`${api.replace(/\/$/, "")}/uploads/`)) return true;
  try {
    const url = new URL(raw);
    const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    return url.protocol === "https:" && url.host === "res.cloudinary.com" && !!cloud && url.pathname.startsWith(`/${cloud}/`);
  } catch {
    return false;
  }
};
const FILE_TAG = /^\[FILE:.*?:(.+?)(?::(?:img|file)(?::\d+)?)?\]$/;
const hasUntrustedAttachment = (content) => {
  if (!content.includes("[FILE:")) return false;
  const match = content.trim().match(FILE_TAG);
  return !match || !isTrustedAttachmentUrl(match[1]);
};

const MAX_MENTIONS = 10;

// Global chat pushes only the @mentioned members, never everyone (#188).
const notifyMentions = async (content, senderId, senderName, messageId) => {
  const pseudos = [...new Set(content.match(/@([\w.-]+)/g) || [])]
    .map((m) => m.slice(1))
    .slice(0, MAX_MENTIONS);
  if (!pseudos.length) return;
  const { rows } = await db.query(
    "SELECT id FROM users WHERE pseudo = ANY($1::text[]) AND id <> $2",
    [pseudos, senderId],
  );
  const body = `${senderName}: ${content.replace(/\[FILE:[^\]]+\]/g, "[Fichier]").slice(0, 200)}`;
  await Promise.all(
    rows.map((r) =>
      sendPushToUser(r.id, {
        title: "HEI STDhub – Mention",
        body,
        tag: `mention-${messageId}`,
        url: "/chat",
        type: "mention",
      }),
    ),
  );
};

uuidParams(router, "id", "userId", "contactId");

const REACTIONS_SUBQUERY = `
  (
    SELECT COALESCE(
      json_agg(json_build_object(
        'userId',   mr.user_id,
        'userName', ru.pseudo,
        'emoji',    mr.emoji
      )),
      '[]'
    )
    FROM message_reactions mr
    LEFT JOIN users ru ON ru.id = mr.user_id
    WHERE mr.message_id = base.id
  ) AS reactions
`;

const search = str(LIMITS.search).trim().optional();
const before = uuid().optional();
const messageBody = z
  .object({
    // Kept as typed: only a blank message is refused.
    content: str(LIMITS.message, "Message vide.").refine((v) => v.trim(), "Message vide."),
    is_global: z.boolean().default(false),
    receiver_id: uuid().nullish(),
    reply_to_id: uuid().nullish(),
  })
  .refine((b) => b.is_global || b.receiver_id, "Destinataire requis.");

// Search users by ref or pseudo
router.get("/search", auth, requirePermission("user:read", "user"), validate({ query: { q: search } }), async (req, res) => {
  const { q } = req.query;
  if (!q) return res.json([]);
  try {
    const { rows } = await db.query(
      `SELECT id, ref, pseudo, role, avatar
       FROM users
       WHERE id != $1 AND deactivated_at IS NULL
         AND (pseudo ILIKE $2 OR ref ILIKE $2)
       ORDER BY pseudo
       LIMIT 10`,
      [req.user.id, `%${q}%`],
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// List contacts with optional search filter and pagination
router.get("/contacts", auth, requirePermission("user:read", "user"), validate({ query: { q: search, limit: count(1, 500, 200), offset: count(0, Number.MAX_SAFE_INTEGER, 0) } }), async (req, res) => {
  try {
    const { q, limit, offset } = req.query;
    const params = [req.user.id];
    // A hidden or erased member stays listed for those who already have a conversation with them.
    let whereClause = `WHERE id != $1 AND (deactivated_at IS NULL OR EXISTS (
      SELECT 1 FROM messages m WHERE NOT m.is_global
        AND ((m.sender_id = $1 AND m.receiver_id = users.id) OR (m.sender_id = users.id AND m.receiver_id = $1))))`;
    if (q) {
      params.push(`%${q}%`);
      whereClause += ` AND (pseudo ILIKE $${params.length} OR ref ILIKE $${params.length})`;
    }
    params.push(limit, offset);
    const { rows } = await db.query(
      `SELECT id, ref, pseudo, role, avatar
       FROM users
       ${whereClause}
       ORDER BY
         CASE role WHEN 'teacher' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END,
         pseudo
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS total FROM users ${whereClause}`,
      params.slice(0, -2),
    );
    res.json({ users: rows, total: countRows[0]?.total || 0 });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Get global chat messages (paginated, last 200 by default, supports before cursor)
router.get("/global", auth, requirePermission("message:read", "message"), validate({ query: { before, limit: count(1, 500, 200) } }), async (req, res) => {
  try {
    const { before, limit: msgLimit } = req.query;
    let query, params;

    if (before) {
      query = `
        SELECT base.*, ${REACTIONS_SUBQUERY}
        FROM (
          SELECT m.*, u.pseudo AS sender_pseudo, u.ref AS sender_ref,
                 u.role AS sender_role, u.avatar AS sender_avatar,
                 rm.content AS reply_to_content,
                  rs.pseudo  AS reply_to_sender
          FROM messages m
          LEFT JOIN users u ON m.sender_id = u.id
          LEFT JOIN messages rm ON rm.id = m.reply_to_id AND rm.is_global = TRUE
          LEFT JOIN users    rs ON rs.id = rm.sender_id
          WHERE m.is_global = TRUE AND m.id < $1
          ORDER BY m.created_at DESC
          LIMIT $2
        ) base`;
      params = [before, msgLimit];
    } else {
      query = `
        SELECT base.*, ${REACTIONS_SUBQUERY}
        FROM (
          SELECT m.*, u.pseudo AS sender_pseudo, u.ref AS sender_ref,
                 u.role AS sender_role, u.avatar AS sender_avatar,
                 rm.content AS reply_to_content,
                  rs.pseudo  AS reply_to_sender
          FROM messages m
          LEFT JOIN users u ON m.sender_id = u.id
          LEFT JOIN messages rm ON rm.id = m.reply_to_id AND rm.is_global = TRUE
          LEFT JOIN users    rs ON rs.id = rm.sender_id
          WHERE m.is_global = TRUE
          ORDER BY m.created_at DESC
          LIMIT $1
        ) base
        ORDER BY base.created_at ASC`;
      params = [msgLimit];
    }

    const { rows } = await db.query(query, params);
    res.json(openRows(rows, MESSAGE_FIELDS));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Get private messages between the caller and another user (paginated)
router.get("/private/:userId", auth, requirePermission("message:read", "message"), validate({ query: { before, limit: count(1, 500, 100) } }), async (req, res) => {
  try {
    const { before, limit: msgLimit } = req.query;
    let query, params;

    if (before) {
      query = `
        SELECT base.*, ${REACTIONS_SUBQUERY}
        FROM (
          SELECT m.*, u.pseudo AS sender_pseudo, u.ref AS sender_ref,
                 u.role AS sender_role, u.avatar AS sender_avatar,
                 rm.content AS reply_to_content,
                  rs.pseudo  AS reply_to_sender
          FROM messages m
          LEFT JOIN users u ON m.sender_id = u.id
          LEFT JOIN messages rm ON rm.id = m.reply_to_id
            AND rm.is_global = FALSE
            AND ((rm.sender_id = $2 AND rm.receiver_id = $3)
                 OR (rm.sender_id = $3 AND rm.receiver_id = $2))
          LEFT JOIN users    rs ON rs.id = rm.sender_id
          WHERE m.is_global = FALSE
            AND m.id < $1
            AND (
              (m.sender_id = $2 AND m.receiver_id = $3)
              OR
              (m.sender_id = $3 AND m.receiver_id = $2)
            )
          ORDER BY m.created_at DESC
          LIMIT $4
        ) base
        ORDER BY base.created_at DESC`;
      params = [before, req.user.id, req.params.userId, msgLimit];
    } else {
      query = `
        SELECT base.*, ${REACTIONS_SUBQUERY}
        FROM (
          SELECT m.*, u.pseudo AS sender_pseudo, u.ref AS sender_ref,
                 u.role AS sender_role, u.avatar AS sender_avatar,
                  rm.content AS reply_to_content,
                  rs.pseudo  AS reply_to_sender
          FROM messages m
          LEFT JOIN users u ON m.sender_id = u.id
          LEFT JOIN messages rm ON rm.id = m.reply_to_id
            AND rm.is_global = FALSE
            AND ((rm.sender_id = $1 AND rm.receiver_id = $2)
                 OR (rm.sender_id = $2 AND rm.receiver_id = $1))
          LEFT JOIN users    rs ON rs.id = rm.sender_id
          WHERE m.is_global = FALSE
            AND (
              (m.sender_id = $1 AND m.receiver_id = $2)
              OR
              (m.sender_id = $2 AND m.receiver_id = $1)
            )
          ORDER BY m.created_at DESC
          LIMIT $3
        ) base
        ORDER BY base.created_at ASC`;
      params = [req.user.id, req.params.userId, msgLimit];
    }

    const { rows } = await db.query(query, params);
    res.json(openRows(rows, MESSAGE_FIELDS));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Send a message (global or private)
router.post("/", auth, requirePermission("message:send", "message"), validate({ body: messageBody }), globalMessageLimiter, privateMessageLimiter, async (req, res) => {
  const { content, receiver_id, is_global, reply_to_id } = req.body;
  if (hasUntrustedAttachment(content))
    return res.status(400).json({ error: "Pièce jointe invalide." });

  try {
    if (!is_global && (await db.query("SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NOT NULL", [receiver_id])).rowCount)
      return res.status(400).json({ error: "Ce compte a été supprimé." });
    const refusal = is_global ? null : await contactRefusal(req.user.id, receiver_id);
    if (refusal) return res.status(403).json({ error: refusal });

    // A reply may only reference a message the sender is allowed to see:
    // a global message, or one from the current conversation.
    let replyId = null;
    let replyToContent = null;
    let replyToSender  = null;
    if (reply_to_id) {
      const { rows: replyRows } = await db.query(
        `SELECT rm.content, u.pseudo AS sender_pseudo
         FROM messages rm
         LEFT JOIN users u ON u.id = rm.sender_id
         WHERE rm.id = $1
           AND (
             ($2::boolean AND rm.is_global = TRUE)
             OR (
               NOT $2::boolean
               AND rm.is_global = FALSE
               AND ((rm.sender_id = $3 AND rm.receiver_id = $4)
                    OR (rm.sender_id = $4 AND rm.receiver_id = $3))
             )
           )`,
        [reply_to_id, is_global, req.user.id, receiver_id ?? null],
      );
      if (replyRows.length) {
        replyId = reply_to_id;
        replyToContent = decrypt(replyRows[0].content);
        replyToSender  = replyRows[0].sender_pseudo;
      } else {
        console.warn(
          `[messages] ignored inaccessible reply_to_id=${reply_to_id} from user ${req.user.id}`,
        );
      }
    }

    const { rows } = await db.query(
      `INSERT INTO messages (sender_id, receiver_id, content, is_global, reply_to_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.user.id, is_global ? null : receiver_id, encrypt(content), is_global, replyId],
    );

    const msg = { ...rows[0], content };

    const { rows: userRows } = await db.query(
      "SELECT pseudo, avatar, ref, role FROM users WHERE id=$1",
      [req.user.id],
    );

    const fullMsg = {
      ...msg,
      sender_pseudo: userRows[0]?.pseudo || "Inconnu",
      sender_avatar: userRows[0]?.avatar || null,
      sender_ref: userRows[0]?.ref || null,
      sender_role: userRows[0]?.role || null,
      reply_to_content: replyToContent,
      reply_to_sender: replyToSender,
      reactions: [],
    };

    const io = req.app.get("io");
    const senderName = userRows[0]?.pseudo || "Inconnu";

    if (is_global) {
      if (io) io.emit("message:global", fullMsg);
      notifyMentions(content, req.user.id, senderName, msg.id)
        .catch((err) => console.error("notifyMentions error (messages):", err?.message));
    } else {
      if (io) {
        io.to(`user:${receiver_id}`).emit("message:private", fullMsg);
        io.to(`user:${req.user.id}`).emit("message:private", fullMsg);

        io.to(`user:${req.user.id}`).emit("unread:update", {
          contactId: receiver_id,
          unread: 0,
          pending: 1,
        });
      }
      sendPushToUser(receiver_id, {
        title: senderName || "Message",
        body: content.replace(/\[FILE:[^\]]+\]/g, "[Fichier]").slice(0, 200),
        tag: `private-${req.user.id}`,
        url: "/chat",
        type: "private_message",
      }).catch((err) => console.error("sendPushToUser error (messages):", err?.message));
    }

    res.status(201).json(fullMsg);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Mark messages as seen in batch
router.patch("/seen", auth, requirePermission("message:seen", "message"), validate({ body: { ids: z.array(uuid(), { error: "IDs requis." }).min(1, "IDs requis.") } }), async (req, res) => {
  const { ids } = req.body;
  try {
    const { rows } = await db.query(
      `UPDATE messages SET seen=TRUE, seen_at=NOW()
       WHERE id = ANY($1::uuid[]) AND receiver_id=$2
       RETURNING id, sender_id`,
      [ids, req.user.id],
    );
    const io = req.app.get("io");
    if (io) {
      for (const row of rows) {
        io.to(`user:${row.sender_id}`).emit("message:seen", {
          messageId: row.id,
          readerId: req.user.id,
        });
      }
    }
    res.json({ updated: rows.length });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Mark a single message as seen (kept for backward compatibility)
router.patch("/:id/seen", auth, requirePermission("message:seen", "message"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `UPDATE messages SET seen=TRUE, seen_at=NOW()
       WHERE id=$1 AND receiver_id=$2
       RETURNING *`,
      [req.params.id, req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Message introuvable." });

    const io = req.app.get("io");
    if (io) {
      io.to(`user:${rows[0].sender_id}`).emit("message:seen", {
        messageId: rows[0].id,
        readerId: req.user.id,
      });
    }

    res.json(openRow(rows[0], MESSAGE_FIELDS));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Get unread counts for the current user
router.get("/unread", auth, requirePermission("message:unread", "message"), async (req, res) => {
  try {
    const userId = req.user.id;

    const { rows: globalRows } = await db.query(
      `SELECT g.last_read_msg_id AS last_read
       FROM global_chat_read g WHERE g.user_id=$1`,
      [userId],
    );
    // Ids are time-ordered (uuidv7): "after the last read one" is id > it.
    const lastRead = globalRows[0]?.last_read ?? null;
    const { rows: globalUnread } = await db.query(
      `SELECT COUNT(*)::int AS count FROM messages
       WHERE is_global=TRUE AND ($1::uuid IS NULL OR id > $1)`,
      [lastRead],
    );

    const { rows: privateUnread } = await db.query(
      `SELECT
         CASE WHEN sender_id=$1 THEN receiver_id ELSE sender_id END AS contact_id,
         COUNT(*) FILTER (WHERE receiver_id=$1 AND seen=FALSE)::int AS unread,
         COUNT(*) FILTER (WHERE sender_id=$1 AND seen=FALSE)::int AS pending
       FROM messages
       WHERE is_global=FALSE
         AND ($1 IN (sender_id, receiver_id))
       GROUP BY contact_id`,
      [userId],
    );

    const contacts = {};
    for (const row of privateUnread) {
      contacts[row.contact_id] = {
        unread: parseInt(row.unread, 10),
        pending: parseInt(row.pending, 10),
      };
    }

    res.json({
      global: parseInt(globalUnread[0]?.count, 10) || 0,
      contacts,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Mark global chat as read up to a given message id
router.post("/global/read", auth, requirePermission("message:read", "message"), validate({ body: { messageId: uuid("messageId requis.") } }), async (req, res) => {
  const { messageId } = req.body;
  try {
    await db.query(
      `INSERT INTO global_chat_read (user_id, last_read_msg_id, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id)
       DO UPDATE SET last_read_msg_id = GREATEST(global_chat_read.last_read_msg_id, $2), updated_at = NOW()`,
      [req.user.id, messageId],
    );
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Reaction/deletion events go only to the people who can see the message.
const emitToConversation = (io, msg, event, payload) => {
  if (!io) return;
  if (msg.is_global) io.to("global-chat").emit(event, payload);
  else io.to(`user:${msg.sender_id}`).to(`user:${msg.receiver_id}`).emit(event, payload);
};

// add reaction to a message (toggle)
router.post("/:id/reactions", auth, requirePermission("message:react", "message"), reactionsLimiter, validate({ body: { emoji: text(10, "emoji requis.").regex(/^\p{RGI_Emoji}$/v, "emoji requis.") } }), async (req, res) => {
  const messageId = req.params.id;
  const { emoji } = req.body;
  const userId = req.user.id;

  try {
    const { rows: visible } = await db.query(
      `SELECT id, is_global, sender_id, receiver_id FROM messages
       WHERE id = $1 AND (is_global OR sender_id = $2 OR receiver_id = $2)`,
      [messageId, userId],
    );
    if (!visible.length) return res.status(404).json({ error: "Message introuvable." });

    const { is_global, sender_id, receiver_id } = visible[0];
    const refusal = !is_global && await contactRefusal(userId, sender_id === userId ? receiver_id : sender_id);
    if (refusal) return res.status(403).json({ error: refusal });

    const { rows: existing } = await db.query(
      `SELECT id, emoji FROM message_reactions
       WHERE message_id = $1 AND user_id = $2`,
      [messageId, userId],
    );

    let action;
    if (existing.length) {
      if (existing[0].emoji === emoji) {
        await db.query("DELETE FROM message_reactions WHERE id = $1", [existing[0].id]);
        action = "removed";
      } else {
        await db.query(
          "UPDATE message_reactions SET emoji = $1 WHERE id = $2",
          [emoji, existing[0].id],
        );
        action = "updated";
      }
    } else {
      await db.query(
        `INSERT INTO message_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3)`,
        [messageId, userId, emoji],
      );
      action = "added";
    }

    const { rows: reactions } = await db.query(
      `SELECT mr.user_id AS "userId", u.pseudo AS "userName", mr.emoji
       FROM message_reactions mr
       LEFT JOIN users u ON u.id = mr.user_id
       WHERE mr.message_id = $1`,
      [messageId],
    );

    emitToConversation(req.app.get("io"), visible[0], "message:reaction", { messageId, reactions });

    res.json({ action, messageId, reactions });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Delete a message (only the sender can delete their own message)
router.delete("/:id", auth, requirePermission("message:delete", "message"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `DELETE FROM messages WHERE id=$1 AND sender_id=$2
       RETURNING id, is_global, receiver_id, sender_id`,
      [req.params.id, req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Message introuvable ou non autorisé." });

    const msg = rows[0];

    emitToConversation(req.app.get("io"), msg, "message:deleted", {
      messageId: msg.id,
      isGlobal: msg.is_global,
      receiverId: msg.receiver_id,
      senderId: msg.sender_id,
    });

    res.json({ message: "Message supprimé." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Upload a file to Cloudinary (or local disk) for chat sharing
router.post("/upload", auth, requirePermission("message:attachment", "message"), uploadLimiter, storage.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Fichier requis." });
  try {
    const f = await storage.saveFile(req.file, "chat");
    res.json({ filename: f.filename, url: f.url, isImage: f.isImage });
  } catch (e) {
    console.error("Upload chat:", e);
    res.status(500).json({ error: "Upload échoué." });
  }
});

router.get("/favorites", auth, requirePermission("message:favorites", "message"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT contact_id FROM chat_favorites WHERE user_id=$1 ORDER BY created_at ASC`,
      [req.user.id],
    );
    res.json(rows.map((r) => r.contact_id));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/favorites", auth, requirePermission("message:favorites", "message"), validate({ body: { contact_id: uuid("contact_id requis.") } }), async (req, res) => {
  const { contact_id } = req.body;
  try {
    const { rows } = await db.query(
      `INSERT INTO chat_favorites (user_id, contact_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING contact_id`,
      [req.user.id, contact_id],
    );
    res.json(rows.map((r) => r.contact_id));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/favorites/:contactId", auth, requirePermission("message:favorites", "message"), async (req, res) => {
  try {
    await db.query(
      `DELETE FROM chat_favorites WHERE user_id=$1 AND contact_id=$2`,
      [req.user.id, req.params.contactId],
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.put("/blocks/:userId", auth, requirePermission("user:block", "user"), async (req, res) => {
  if (req.params.userId === req.user.id) return res.status(400).json({ error: "Vous ne pouvez pas vous bloquer vous-même." });
  try {
    const { rowCount } = await db.query("SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL", [req.params.userId]);
    if (!rowCount) return res.status(404).json({ error: "Utilisateur introuvable." });
    await db.query("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.user.id, req.params.userId]);
    res.json({ blocked: true });
  } catch (err) {
    console.error("PUT /messages/blocks:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/blocks/:userId", auth, requirePermission("user:block", "user"), async (req, res) => {
  try {
    await db.query("DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2", [req.user.id, req.params.userId]);
    res.json({ blocked: false });
  } catch (err) {
    console.error("DELETE /messages/blocks:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
