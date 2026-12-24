const crypto = require("crypto");
const express = require("express");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const requireFreshCode = require("../middleware/requireFreshCode");
const { validate, z, str, text, email, count, page } = require("../middleware/validate");
const { LIMITS } = require("../../shared/limits");
const { logAdminAction } = require("../services/auditLog");
const { emailLookup, codeLookup, encrypt, openRow, openRows, USER_FIELDS } = require("../services/crypto");
const { uuidParams } = require("../services/ids");
const { limiter, byUser } = require("../services/rateLimit");
const {
      revokeUserSessions,
      disconnectUser,
      resetTwoFactor,
} = require("../services/sessionService");
const { eraseAccount } = require("../services/accountDeletion");
const { twoFactorColumn } = require("../services/twoFactor");
const { alertPrivileged, sendPushToUser } = require("../services/notificationService");

const router = express.Router();

uuidParams(router, "id");

const ROLES = ["student", "teacher", "admin", "bde", "developer"];
const role = z.enum(ROLES, { error: "Rôle invalide." });
const invitationBody = {
  role: z.enum(["student", "teacher"], { error: "Rôle invalide." }),
  max_uses: count(1, 10000, 1),
};
// "student,bde" filters on both roles.
const usersQuery = {
  ...page,
  q: str(LIMITS.email).trim().optional(),
  role: str(100)
    .optional()
    .transform((v) => (v || "").split(",").map((r) => r.trim()).filter(Boolean))
    .pipe(z.array(role)),
};

const invitationLimiter = limiter({
      name: "invitations",
      windowMs: 60 * 60 * 1000,
      max: 30,
      keyGenerator: byUser,
      message: { error: "Trop d'invitations créées, réessayez plus tard." },
});

const PRIVILEGED_ROLES = ["admin", "developer"];

/**
 * Loads the target user and enforces the privileged-account rule:
 * only a developer may act on another admin or developer account.
 * Sends the error response itself and returns null when the action is refused.
 */
const loadManageableTarget = async (req, res) => {
      const { rows } = await db.query(
            "SELECT id, ref, role, email FROM users WHERE id=$1 AND deleted_at IS NULL",
            [req.params.id],
      );
      if (!rows.length) {
            res.status(404).json({ error: "Utilisateur introuvable." });
            return null;
      }
      const target = openRow(rows[0], USER_FIELDS);
      // Developer-only rule is enforced here; admin/developer self-mgmt
      // and cross-role edits are handled by the route handler.
      if (
            req.user.role !== "developer" &&
            target.id !== req.user.id &&
            PRIVILEGED_ROLES.includes(target.role)
      ) {
            res.status(403).json({
                  error: "Seul un développeur peut modifier un compte admin ou développeur.",
            });
            return null;
      }
      return target;
      };

      router.get("/stats", auth, requirePermission("user:list", "user"), async (req, res) => {
      try {
            const [counts, byRole] = await Promise.all([
                  db.query(`
                    SELECT
                      (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS total_users,
                      (SELECT COUNT(*) FROM messages) AS total_messages
                  `),
                  db.query("SELECT role, COUNT(*) FROM users WHERE deleted_at IS NULL GROUP BY role"),
            ]);
            res.json({
                  total_users: parseInt(counts.rows[0].total_users),
                  total_messages: parseInt(counts.rows[0].total_messages),
                  by_role: byRole.rows,
            });
      } catch (err) {
            console.error("ERROR GET STATS:", err.message, err.stack);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.get("/next-pseudo", auth, requirePermission("user:list", "user"), async (req, res) => {
      try {
            const { rows } = await db.query(
              `SELECT COALESCE(MAX(CAST(REGEXP_REPLACE(pseudo, '^new_user0*', '') AS INTEGER)), 0) AS last_num FROM users WHERE pseudo ~ '^new_user[0-9]+$'`
            );
            res.json({ next: parseInt(rows[0]?.last_num || 0) + 1 });
      } catch (err) {
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.get("/users", auth, requirePermission("user:list", "user"), validate({ query: usersQuery }), async (req, res) => {
      try {
            const { q, role: roles, limit: pageLimit, offset: pageOffset } = req.query;

            let countQuery = "SELECT COUNT(*) FROM users WHERE deleted_at IS NULL";
            let query = `
                  SELECT id, ref, nom, prenom, email, pseudo, role, COALESCE(ues, '{}') AS ues, created_at, suspended_at, ${twoFactorColumn("users")}
                  FROM users
                  WHERE deleted_at IS NULL
            `;
            const params = [];
            if (q) {
                  // Emails are encrypted: an email matches exactly, ref and pseudo partially.
                  params.push(`%${q}%`, emailLookup(q));
                  const filter = ` AND (ref ILIKE $${params.length - 1} OR pseudo ILIKE $${params.length - 1} OR email_lookup = $${params.length})`;
                  countQuery += filter;
                  query += filter;
            }
            if (roles.length > 0) {
                  params.push(roles);
                  const filter = ` AND role = ANY($${params.length}::user_role[])`;
                  countQuery += filter;
                  query += filter;
            }
            query += " ORDER BY ref ASC";
            params.push(pageLimit);
            query += ` LIMIT $${params.length}`;
            params.push(pageOffset);
            query += ` OFFSET $${params.length}`;

            const [dataResult, countResult] = await Promise.all([
                  db.query(query, params),
                  db.query(countQuery, params.slice(0, params.length - 2)),
            ]);
            res.json({
                  users: openRows(dataResult.rows, USER_FIELDS),
                  total: parseInt(countResult.rows[0]?.count || 0),
                  limit: pageLimit,
                  offset: pageOffset,
            });
      } catch (err) {
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.patch("/users/:id/role", auth, requirePermission("user:manage", "user"), validate({ body: { role } }), requireFreshCode, async (req, res) => {
      const { role } = req.body;
      if (req.params.id === req.user.id)
            return res.status(403).json({ error: "Impossible de modifier votre propre rôle." });
      // Granting developer needs a second developer's approval (#131), which
      // does not exist yet: the role is never granted through the API.
      if (role === "developer")
            return res.status(403).json({
                  error: "Le rôle développeur ne s'attribue pas via l'API.",
            });
      if (role === "admin" && req.user.role !== "developer")
            return res.status(403).json({
                  error: "Seul un développeur peut attribuer le rôle admin.",
            });

      try {
            const target = await loadManageableTarget(req, res);
            if (!target) return;
            const client = await db.pool.connect();
            let updated;
            try {
                  await client.query("BEGIN");
                  const { rows } = await client.query(
                        `UPDATE users SET role=$1, token_version = token_version + 1
                         WHERE id=$2
                         RETURNING id, ref, pseudo, role, token_version`,
                        [role, target.id],
                  );
                  updated = rows[0];
                  await revokeUserSessions(target.id, "role_change", {
                        client,
                        bumpVersion: false,
                  });
                  await client.query("COMMIT");
            } catch (err) {
                  await client.query("ROLLBACK").catch(() => {});
                  throw err;
            } finally {
                  client.release();
            }
            disconnectUser(req.app.get("io"), target.id, "role_change");
            await logAdminAction(req, "user.role.update", target.id, {
                  from: target.role,
                  to: role,
            });
            res.json(updated);
      } catch (err) {
            // chk_ref_format ties each role to a ref prefix (STD/PROF/ADMIN/DEV)
            if (err.code === "23514")
                  return res.status(400).json({
                        error: "Ce rôle est incompatible avec la référence de l'utilisateur.",
                  });
            console.error("ERREUR PATCH ROLE:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.patch("/users/:id/email", auth, requirePermission("user:manage", "user"), validate({ body: { email: email("Email invalide.") } }), requireFreshCode, async (req, res) => {
      const { email: newEmail } = req.body;
      try {
            const target = await loadManageableTarget(req, res);
            if (!target) return;
            const client = await db.pool.connect();
            let updated;
            try {
                  await client.query("BEGIN");
                  const { rows } = await client.query(
                        `UPDATE users SET email=$1, email_lookup=$2 WHERE id=$3
                         RETURNING id, ref, email`,
                        [encrypt(newEmail), emailLookup(newEmail), target.id],
                  );
                  updated = openRow(rows[0], USER_FIELDS);
                  await revokeUserSessions(target.id, "email_change", {
                        client,
                        bumpVersion: false,
                  });
                  await client.query("COMMIT");
            } catch (err) {
                  await client.query("ROLLBACK").catch(() => {});
                  throw err;
            } finally {
                  client.release();
            }
            disconnectUser(req.app.get("io"), target.id, "email_change");
            await logAdminAction(req, "user.email.update", target.id, {
                  from: target.email,
                  to: updated.email,
            });
            res.json(updated);
      } catch (err) {
            if (err.code === "23505")
                  return res.status(409).json({ error: "Email déjà utilisé." });
            console.error("ERREUR PATCH EMAIL:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

// Suspending closes every session and ends push notifications; the account and its content stay (#183).
router.patch("/users/:id/suspension", auth, requirePermission("user:manage", "user"), validate({ body: { suspended: z.boolean({ error: "Champ requis." }) } }), requireFreshCode, async (req, res) => {
      const { suspended } = req.body;
      if (req.params.id === req.user.id)
            return res.status(403).json({ error: "Impossible de suspendre votre propre compte." });
      try {
            const target = await loadManageableTarget(req, res);
            if (!target) return;
            const client = await db.pool.connect();
            let updated;
            try {
                  await client.query("BEGIN");
                  const { rows } = await client.query(
                        `UPDATE users SET suspended_at = CASE WHEN $1 THEN COALESCE(suspended_at, NOW()) END
                         WHERE id=$2
                         RETURNING id, ref, suspended_at`,
                        [suspended, target.id],
                  );
                  updated = rows[0];
                  if (suspended) {
                        // The new token version also stops a login that is waiting for its 2FA code.
                        await revokeUserSessions(target.id, "suspended", { client });
                        await client.query("DELETE FROM push_subscriptions WHERE user_id=$1", [target.id]);
                  }
                  await client.query("COMMIT");
            } catch (err) {
                  await client.query("ROLLBACK").catch(() => {});
                  throw err;
            } finally {
                  client.release();
            }
            if (suspended) disconnectUser(req.app.get("io"), target.id, "suspended");
            await logAdminAction(req, suspended ? "user.suspend" : "user.unsuspend", target.id, { ref: target.ref });
            res.json(updated);
      } catch (err) {
            console.error("ERREUR SUSPENSION:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

// For a member who lost their phone and recovery codes (#181). They sign in with their password,
// then enroll again.
router.delete("/users/:id/two-factor", auth, requirePermission("user:twoFactorReset", "user"), requireFreshCode, async (req, res) => {
      if (req.params.id === req.user.id)
            return res.status(403).json({ error: "Un autre développeur doit réinitialiser votre double authentification." });
      try {
            const target = await loadManageableTarget(req, res);
            if (!target) return;
            if (!(await resetTwoFactor(target.id)))
                  return res.status(400).json({ error: "Ce compte n'a pas de double authentification." });
            disconnectUser(req.app.get("io"), target.id, "2fa_reset");
            await logAdminAction(req, "auth.2fa.reset", target.id, { ref: target.ref });
            await alertPrivileged("Double authentification réinitialisée", `La double authentification de ${target.ref} a été retirée par ${req.user.ref}.`);
            sendPushToUser(target.id, {
                  title: "Double authentification retirée",
                  body: "Un développeur a retiré votre double authentification. Si vous ne l'avez pas demandé, prévenez l'équipe.",
                  tag: "two-factor",
                  url: "/profile",
                  type: "security",
            }).catch(() => {});
            res.json({ success: true });
      } catch (err) {
            console.error("ERREUR RESET 2FA:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.delete("/users/:id", auth, requirePermission("user:delete", "user"), requireFreshCode, async (req, res) => {
      if (req.params.id === req.user.id)
            return res
                  .status(400)
                  .json({
                        error: "Impossible de supprimer votre propre compte.",
                  });
      try {
            const target = await loadManageableTarget(req, res);
            if (!target) return;
            await eraseAccount(target.id);
            disconnectUser(req.app.get("io"), target.id, "account_deleted");
            await logAdminAction(req, "user.delete", target.id, {
                  ref: target.ref,
                  role: target.role,
            });
            res.json({ success: true });
      } catch (err) {
            console.error("ERREUR DELETE USER:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.patch("/users/:id/role-upgrade", auth, requirePermission("user:roleUpgrade", "user"), requireFreshCode, async (req, res) => {
      try {
            const { rows } = await db.query(
                  "SELECT id, role FROM users WHERE id = $1 AND deleted_at IS NULL",
                  [req.params.id],
            );
            if (!rows.length)
                  return res.status(404).json({ error: "Utilisateur introuvable." });
            if (rows[0].role !== "student")
                  return res.status(400).json({ error: "Seuls les étudiants peuvent être promus au BDE." });
            const client = await db.pool.connect();
            let updated;
            try {
                  await client.query("BEGIN");
                  const { rows: upgraded } = await client.query(
                        `UPDATE users SET role = 'bde', token_version = token_version + 1
                         WHERE id = $1
                         RETURNING id, ref, role, token_version`,
                        [req.params.id],
                  );
                  updated = upgraded[0];
                  await revokeUserSessions(rows[0].id, "role_change", {
                        client,
                        bumpVersion: false,
                  });
                  await client.query("COMMIT");
            } catch (err) {
                  await client.query("ROLLBACK").catch(() => {});
                  throw err;
            } finally {
                  client.release();
            }
            disconnectUser(req.app.get("io"), rows[0].id, "role_change");
            await logAdminAction(req, "user.role.upgrade", rows[0].id, {
                  from: "student",
                  to: "bde",
            });
            res.json(updated);
      } catch (err) {
            console.error("ERREUR ROLE-UPGRADE:", err.message);
            res.status(500).json({ error: "Erreur serveur." });
      }
});

// Everything but the code, which is only stored as a digest.
const INVITATION_FIELDS = "id, role, used, used_by, created_by, max_uses, use_count, expires_at, created_at";

const INVITE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const INVITE_RANDOM_LENGTH = 10; // "HEI-PROF-" + 10 = 19 chars, fits VARCHAR(20)

const generateInviteCode = (role) => {
      const prefixes = {
            student: "HEI-STD",
            teacher: "HEI-PROF",
      };
      const random = Array.from(
            { length: INVITE_RANDOM_LENGTH },
            () => INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)],
      ).join("");
      return `${prefixes[role]}-${random}`;
};

router.post("/invitations", auth, requirePermission("user:inviteCreate", "user"), validate({ body: invitationBody }), invitationLimiter, async (req, res) => {
      const { role, max_uses: uses } = req.body;

      const code = generateInviteCode(role);
      const expires_at = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      try {
            const { rows } = await db.query(
                  `INSERT INTO invitations (code, role, max_uses, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${INVITATION_FIELDS}`,
                  [codeLookup(code), role, uses, req.user.id, expires_at],
            );
            await logAdminAction(req, "invitation.create", null, {
                  invitation_id: rows[0].id,
                  role,
                  max_uses: uses,
            });
            // Only its digest is stored: the code is shown this once.
            res.status(201).json({ ...rows[0], code });
      } catch (err) {
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.post("/invitations/bulk", auth, requirePermission("user:inviteBulkCreate", "user"), validate({ body: { ...invitationBody, count: count(1, 1000, 1) } }), invitationLimiter, async (req, res) => {
  const { role, count: qty, max_uses: uses } = req.body;

  const expires_at = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  try {
    const codes = [];
    const batchSize = 100;
    for (let i = 0; i < qty; i += batchSize) {
      const currentBatchSize = Math.min(batchSize, qty - i);
      const valueStrings = [];
      const valueParams = [];
      let paramIdx = 1;
      for (let j = 0; j < currentBatchSize; j++) {
        const code = generateInviteCode(role);
        codes.push({
          code,
          role,
          max_uses: uses,
          created_by: req.user.id,
          expires_at,
        });
        valueStrings.push(
          `($${paramIdx}, $${paramIdx + 1}, $${paramIdx + 2}, $${paramIdx + 3}, $${paramIdx + 4})`,
        );
        valueParams.push(
          codeLookup(code),
          role,
          uses,
          req.user.id,
          expires_at,
        );
        paramIdx += 5;
      }
      await db.query(
        `INSERT INTO invitations (code, role, max_uses, created_by, expires_at) VALUES ${valueStrings.join(", ")}`,
        valueParams,
      );
    }
    await logAdminAction(req, "invitation.bulk_create", null, {
      role,
      count: codes.length,
      max_uses: uses,
    });
    res.status(201).json({ count: codes.length, codes });
  } catch (err) {
    console.error("ERREUR bulk invitations:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/invitations", auth, requirePermission("user:list", "user"), validate({ query: page }), async (req, res) => {
      try {
            const { limit: pageLimit, offset: pageOffset } = req.query;

            const [dataResult, countResult] = await Promise.all([
                  db.query(
                        `SELECT ${INVITATION_FIELDS} FROM invitations ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
                        [pageLimit, pageOffset],
                  ),
                  db.query("SELECT COUNT(*) FROM invitations"),
            ]);
            res.json({
                  invitations: dataResult.rows,
                  total: parseInt(countResult.rows[0]?.count || 0),
                  limit: pageLimit,
                  offset: pageOffset,
            });
      } catch (err) {
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.delete("/invitations/:id", auth, requirePermission("user:inviteCreate", "user"), async (req, res) => {
      try {
            await db.query("DELETE FROM invitations WHERE id=$1", [
                  req.params.id,
            ]);
            await logAdminAction(req, "invitation.delete", null, {
                  invitation_id: req.params.id,
            });
            res.json({ success: true });
      } catch (err) {
            res.status(500).json({ error: "Erreur serveur." });
      }
});

router.patch("/users/:id/ues", auth, requirePermission("user:ueAssign", "user"), validate({ body: { ues: z.array(text(LIMITS.ue), { error: "Le champ UEs doit être un tableau." }).max(100) } }), async (req, res) => {
      const { ues } = req.body;

      try {
            const { rows } = await db.query(
                  "UPDATE users SET ues = $1, updated_at = NOW() WHERE id = $2 RETURNING id, ues",
                  [ues, req.params.id]
            );

            if (rows.length === 0) {
                  return res.status(404).json({ error: "Utilisateur non trouvé." });
            }

            res.json(rows[0]);
      } catch (err) {
            console.error("ERREUR PATCH /admin/users/:id/ues:", err);
            res.status(500).json({ error: "Erreur serveur lors de la mise à jour des UEs." });
      }
});

module.exports = router;
