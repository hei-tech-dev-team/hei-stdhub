const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { ipKeyGenerator } = require("express-rate-limit");
const { limiter } = require("../services/rateLimit");
const { logAdminAction } = require("../services/auditLog");
const db = require("../db");
const { emailLookup, codeLookup, lookup, openRow, USER_FIELDS, sealUser } = require("../services/crypto");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const { validate, z, str, text, email } = require("../middleware/validate");
const { LIMITS } = require("../../shared/limits");
const { can, needsTwoFactor } = require("../../shared/permissions");
const twoFactor = require("../services/twoFactor");
const storage = require("../services/storage");
const { sendPasswordResetEmail } = require("../services/mailer");
const { sendPushToUser } = require("../services/notificationService");
const { signAccessToken, verifyAccessToken, signStepToken, verifyStepToken } = require("../services/tokenAuth");
const {
  createSession,
  markTwoFactor,
  publicUser,
  rotateSession,
  revokeSessionByRefreshToken,
  revokeOwnedSession,
  revokeUserSessions,
  revokeAllForUser,
  disconnectUser,
  listSessions,
  invalidateUserCache,
} = require("../services/sessionService");
const {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  cookieOptions,
  deviceCookieOptions,
  clearCookieOptions,
} = require("../config/auth");

const capitalize = (str) =>
  str
    .trim()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

const genericForgotPasswordResponse = {
  message: "Si un compte existe avec cet email, un lien de réinitialisation vous a été envoyé.",
};

const { uuidParams } = require("../services/ids");
const router = express.Router();
uuidParams(router, "id");

// Same origins as CORS (#141): localhost only outside production.
const ORIGIN_ALLOWLIST = [
  process.env.CLIENT_URL,
  ...(process.env.CORS_ORIGINS || "").split(","),
  ...(process.env.NODE_ENV === "production" ? [] : ["http://localhost:5173", "http://localhost:3000"]),
]
  .map((o) => o?.trim())
  .filter(Boolean);

const parseCookies = (header) => {
  const cookies = {};
  if (!header) return cookies;
  header.split(";").forEach((part) => {
    const index = part.indexOf("=");
    if (index === -1) return;
    const key = part.slice(0, index).trim();
    if (!key) return;
    try {
      cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      cookies[key] = part.slice(index + 1).trim();
    }
  });
  return cookies;
};

const getRefreshCookie = (req) =>
  parseCookies(req.headers.cookie)[REFRESH_COOKIE_NAME] || null;

const checkOrigin = (req) => {
  const origin = req.get("origin");
  return !origin || ORIGIN_ALLOWLIST.includes(origin);
};

const clientKey = (req) => ipKeyGenerator(req.clientIp || req.ip);

// The cookie holds one keyed digest per account, so it cannot be forged and names nobody. The
// token version makes every browser "new" again after a password change.
const MAX_REMEMBERED_ACCOUNTS = 5;
/** Marks this browser as used by the account. False when it was not already. */
const rememberDevice = (req, res, user) => {
  const digest = lookup(`device:${user.id}:${user.token_version ?? 0}`);
  const seen = (parseCookies(req.headers.cookie)[DEVICE_COOKIE_NAME] || "").split(".").filter(Boolean);
  const kept = [digest, ...seen.filter((d) => d !== digest)].slice(0, MAX_REMEMBERED_ACCOUNTS);
  res.cookie(DEVICE_COOKIE_NAME, kept.join("."), deviceCookieOptions());
  return seen.includes(digest);
};

const issueSession = async (
  req,
  res,
  user,
  { status = 200, extra = {}, client, twoFactor = false, alertNewDevice = false } = {},
) => {
  const session = await createSession({
    user,
    req,
    client,
    io: req.app.get("io"),
    twoFactor,
  });
  res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, cookieOptions());
  const known = rememberDevice(req, res, user);
  if (alertNewDevice && !known) {
    await logAdminAction(req, "auth.login.new_device", user.id);
    sendPushToUser(user.id, {
      title: "Connexion depuis un nouvel appareil",
      body: "Si ce n'était pas vous, changez votre mot de passe : tous vos autres appareils seront déconnectés.",
      tag: "new-device",
      url: "/profile",
      type: "security",
    }).catch(() => {});
  }
  res.set("Cache-Control", "no-store");
  return res.status(status).json({
    token: signAccessToken({
      id: user.id,
      session_id: session.id,
      token_version: user.token_version ?? 0,
    }),
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    csrf_token: session.csrfToken,
    user: publicUser(user),
    ...extra,
  });
};

// Failed logins per account, whatever the IP (#136): stops a distributed
// password guess on one ref. Successful logins are not counted.
const REF_FORMAT = /^(STD\d{5,}|PROF\d{3,}|ADMIN\d{3,}|DEV\d{3,})$/;

// Members sign in with their school ref, email or pseudo (#182).
const LOGIN_FIELDS = `id, ref, nom, prenom, email, pseudo, password, role, ues, avatar, first_login,
              token_version, must_change_password, suspended_at, deactivated_at, deletion_at, ${twoFactor.twoFactorColumn("users")}`;
const findLoginUser = async (value) => {
  const where = value.includes("@")
    ? ["email_lookup = $1", emailLookup(value)]
    : REF_FORMAT.test(value.toUpperCase())
      ? ["ref = $1", value.toUpperCase()]
      : ["lower(pseudo) = lower($1)", value];
  const { rows } = await db.query(`SELECT ${LOGIN_FIELDS} FROM users WHERE ${where[0]}`, [where[1]]);
  return openRow(rows[0], USER_FIELDS) || null;
};

// Failed logins per account, whatever the IP or the identifier used: the key
// is the resolved account, so switching between ref, email and pseudo does
// not reset the budget. Successful logins are not counted (#136, #182).
const LOGIN_MAX_FAILURES = 10;
const loginAccountLimiter = limiter({
  name: "login-account",
  windowMs: 15 * 60 * 1000,
  max: LOGIN_MAX_FAILURES,
  skipSuccessfulRequests: true,
  keyGenerator: async (req) => {
    req.loginUser = await findLoginUser(req.body.ref);
    if (req.loginUser) return `user:${req.loginUser.id}`;
    return `unknown:${req.body.ref.toLowerCase()}`;
  },
  handler: async (req, res, next, options) => {
    if (req.rateLimit.used === options.limit + 1)
      await logAdminAction(req, "auth.login.locked", req.loginUser?.id ?? null, { identifier: req.body.ref });
    res.status(options.statusCode).json(options.message);
  },
  message: { error: "Trop de tentatives sur ce compte, réessayez dans 15 minutes." },
});

// Progressive delay before answering after a few failures, same for known and
// unknown accounts so timing reveals nothing.
const LOGIN_DELAY_STEP_MS = process.env.NODE_ENV === "test" ? 5 : 500;
const loginDelay = (used) =>
  new Promise((r) => setTimeout(r, Math.min(Math.max(used - 3, 0) * LOGIN_DELAY_STEP_MS, 8 * LOGIN_DELAY_STEP_MS)));

// Hash bcrypt factice : comparé quand la référence n'existe pas, pour que le
// temps de réponse ne révèle pas l'existence du compte (anti-énumération).
const DUMMY_HASH = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

// Reset links and 6-character codes are stored as keyed digests: a database
// dump is not enough to brute-force a short code offline.
const hashResetToken = (token) => codeLookup(token);

const resetPasswordLimiter = limiter({
  name: "reset-password",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 6,
  message: { error: "Trop de tentatives, merci de réessayer dans 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
});

const tryGetAdminFromToken = async (req) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  try {
    const user = await verifyAccessToken(header.split(" ")[1]);
    // The role always comes from the database (verifyAccessToken re-queries
    // the users table); the decision itself comes from the shared model.
    return user && can(user, "user:inviteCreate", "user") ? user : null;
  } catch {
    return null;
  }
};

const INVITE_ROLE_LABELS = {
  student: "étudiants",
  teacher: "professeurs",
  bde: "BDE",
};

const FIELDS_REQUIRED = "Tous les champs sont requis.";
const newPassword = (error) => str(LIMITS.password, error).min(6, "Minimum 6 caractères.");
const registerBody = {
  ref: text(LIMITS.ref, FIELDS_REQUIRED).toUpperCase(),
  nom: text(LIMITS.name, FIELDS_REQUIRED),
  prenom: text(LIMITS.name, FIELDS_REQUIRED),
  email: email(FIELDS_REQUIRED),
  pseudo: text(LIMITS.pseudo, FIELDS_REQUIRED),
  // Missing when an admin creates the account: the server generates it.
  password: newPassword().nullish(),
  role: str(20).nullish(),
  inviteCode: str(LIMITS.inviteCode).trim().nullish(),
  ues: z.array(text(LIMITS.ue)).max(100).nullish(),
};
// Recovery forms: any text, so the answer never says whether an address is valid.
const recoveryEmail = (error) => text(254, error).toLowerCase();

router.post("/register", validate({ body: registerBody }), async (req, res) => {
  const {
    ref: refUpper,
    nom,
    prenom,
    email: emailLower,
    pseudo,
    password,
    role: bodyRole,
    inviteCode,
    ues,
  } = req.body;

  const adminUser = await tryGetAdminFromToken(req);
  // Accounts created by an admin get a random one-time password, never one
  // chosen in the client (it used to be a constant shipped in the bundle).
  const adminCreated = !inviteCode && Boolean(adminUser);
  if (!password && !adminCreated)
    return res.status(400).json({ error: FIELDS_REQUIRED });
  if (!inviteCode && !adminUser)
    return res.status(400).json({ error: "Code d'invitation requis." });
  const temporaryPassword = adminCreated ? crypto.randomBytes(12).toString("base64url") : null;

  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");

    let role;

    if (inviteCode) {
      // Le rôle effectif vient UNIQUEMENT du code, jamais du body client.
      const { rows } = await client.query(
        `SELECT * FROM invitations WHERE code = $1 FOR UPDATE`,
        [codeLookup(inviteCode)],
      );
      const invite = rows[0];
      if (
        !invite ||
        invite.use_count >= invite.max_uses ||
        new Date(invite.expires_at) <= new Date()
      ) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Code d'invitation invalide ou expiré." });
      }
      role = invite.role;
      if (bodyRole && bodyRole !== role) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          error: `Ce code d'invitation est réservé aux ${INVITE_ROLE_LABELS[role] || role}.`,
        });
      }
    } else {
      // Chemin token admin/developer sans code : création limitée à ces rôles.
      role = bodyRole;
      if (!["student", "teacher", "bde"].includes(role)) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Rôle non autorisé à l'inscription." });
      }
    }

    if (role === "student" || role === "bde") {
      if (!/^STD\d{5,}$/.test(refUpper)) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Un étudiant doit avoir une référence STDxxxxx." });
      }
      if (
        role === "student" &&
        !/^hei\.[a-zA-Z0-9._%+-]+@gmail\.com$/.test(emailLower)
      ) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Un étudiant doit utiliser un email HEI (@gmail.com)." });
      }
    } else if (role === "teacher") {
      if (!/^PROF\d{3,}$/.test(refUpper)) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Un professeur doit avoir une référence PROFxxxxx." });
      }
      if (!ues || !Array.isArray(ues) || ues.length === 0) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Un professeur doit avoir au moins une UE." });
      }
      const { rows: existingUes } = await client.query(
        "SELECT ue FROM custom_ues WHERE ue = ANY($1::text[])",
        [ues],
      );
      if (existingUes.length !== new Set(ues).size) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Une ou plusieurs UE sont inconnues." });
      }
    }

    const existingRef = await client.query(
      "SELECT id FROM users WHERE ref=$1", [refUpper],
    );
    if (existingRef.rows.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Référence déjà utilisée." });
    }

    const existingEmail = await client.query(
      "SELECT id FROM users WHERE email_lookup=$1", [emailLookup(emailLower)],
    );
    if (existingEmail.rows.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Email déjà utilisé." });
    }

    const existingPseudo = await client.query(
      "SELECT id FROM users WHERE pseudo=$1", [capitalize(pseudo)],
    );
    if (existingPseudo.rows.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Pseudo déjà pris." });
    }

    const hash = await bcrypt.hash(temporaryPassword || password, 10);
    const sealed = sealUser({ nom: capitalize(nom), prenom: capitalize(prenom), email: emailLower });
    const { rows } = await client.query(
      `INSERT INTO users (ref, nom, prenom, email, email_lookup, pseudo, password, role, ues, must_change_password)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
 RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, first_login, token_version`,
      [
        refUpper,
        sealed.nom,
        sealed.prenom,
        sealed.email,
        sealed.email_lookup,
        capitalize(pseudo),
        hash,
        role,
        ues || [],
        adminCreated,
      ],
    );

    const newUser = openRow(rows[0], USER_FIELDS);

    if (inviteCode) {
      // Consommation atomique dans la même transaction que l'INSERT user :
      // le SELECT ... FOR UPDATE ci-dessus a verrouillé la ligne, deux
      // inscriptions concurrentes sur un code max_uses=1 ne peuvent pas
      // toutes les deux passer.
      const consumed = await client.query(
        `UPDATE invitations
         SET use_count = use_count + 1, used_by = $1
         WHERE code = $2 AND use_count < max_uses AND expires_at > NOW()`,
        [newUser.id, codeLookup(inviteCode)],
      );
      if (consumed.rowCount === 0) {
        await client.query("ROLLBACK");
        return res
          .status(400)
          .json({ error: "Code d'invitation invalide ou expiré." });
      }
    }

    await client.query("COMMIT");

    try {
      const io = req.app.get("io");
      // Only the admin panel listens; the payload carries email and full name.
      if (io) io.to("user-admins").emit("user:registered", newUser);
    } catch (_) {}

    if (adminCreated) {
      // Shown once to the admin, who hands it over; never a session for the admin.
      return res.status(201).json({ user: publicUser(newUser), temporary_password: temporaryPassword });
    }
    return issueSession(req, res, newUser, {
      status: 201,
      extra: { first_login: true },
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  } finally {
    client.release();
  }
});

const LOGIN_REQUIRED = "Identifiant et mot de passe requis.";
const loginBody = {
  ref: text(LIMITS.loginIdentifier, LOGIN_REQUIRED),
  password: str(LIMITS.password, LOGIN_REQUIRED).min(1, LOGIN_REQUIRED),
};

router.post("/login", validate({ body: loginBody }), loginAccountLimiter, async (req, res) => {
  const { ref, password } = req.body;

  try {
    await loginDelay(req.rateLimit?.used ?? 0);
    const user = req.loginUser;
    // Same message, status and bcrypt cost whether the account exists or not.
    const valid = await bcrypt.compare(password, user?.password || DUMMY_HASH);
    // A suspended account gets that answer too (#183).
    if (!user || !valid || user.suspended_at) {
      await logAdminAction(req, "auth.login.failed", user?.id ?? null, { identifier: ref });
      return res.status(401).json({ error: "Identifiant ou mot de passe incorrect." });
    }

    // Password alone is not enough: no session until the second step (#181).
    if (user.two_factor) {
      res.set("Cache-Control", "no-store");
      return res.json({
        two_factor_required: true,
        challenge: signStepToken("login", user, { ttl: "5m" }),
      });
    }
    return await completeLogin(req, res, user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const completeLogin = async (req, res, user) => {
  // Logging in is also how a member brings a deactivated account back (#183). One waiting to be
  // erased stays hidden until they cancel.
  if (user.first_login || (user.deactivated_at && !user.deletion_at))
    await db.query("UPDATE users SET first_login = FALSE, deactivated_at = CASE WHEN deletion_at IS NOT NULL THEN deactivated_at END WHERE id = $1", [user.id]);
  return issueSession(req, res, user, {
    // Reached with a second factor only through /2fa/verify.
    twoFactor: user.two_factor,
    alertNewDevice: !user.first_login,
    extra: {
      first_login: user.first_login,
      must_change_password: user.must_change_password,
      access: {
        role: user.role,
        bde: user.role === "bde",
        admin: user.role === "admin",
        teacher: user.role === "teacher",
        developer: user.role === "developer",
      },
    },
  });
};

// ─── Second factor (#181) ────────────────────────────────────────────────────

const TOTP_REQUIRED = "Code requis.";
const twoFactorCode = text(LIMITS.twoFactorCode, TOTP_REQUIRED);
const WRONG_CODE = "Code incorrect ou déjà utilisé.";

const notifyTwoFactor = (userId, title, body) =>
  sendPushToUser(userId, { title, body, tag: "two-factor", url: "/profile", type: "security" }).catch(() => {});

// Wrong codes per account, whatever the IP and the route: a 6-digit code must
// not be guessable. Successful requests are not counted.
const twoFactorLimiter = limiter({
  name: "two-factor",
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${req.user?.id ?? req.challenge.sub}`,
  handler: async (req, res, next, options) => {
    if (req.rateLimit.used === options.limit + 1) {
      const userId = req.user?.id ?? req.challenge.sub;
      await logAdminAction(req, "auth.2fa.locked", userId);
      notifyTwoFactor(userId, "Codes de connexion refusés", "Plusieurs codes incorrects ont été saisis sur votre compte. Si ce n'était pas vous, changez votre mot de passe.");
    }
    res.status(options.statusCode).json(options.message);
  },
  message: { error: "Trop de codes incorrects, réessayez dans 15 minutes." },
});

/** Uses up a code and records the outcome. False when it is wrong. */
const checkCode = async (req, userId, code) => {
  const kind = await twoFactor.consumeCode(userId, code);
  if (!kind) await logAdminAction(req, "auth.2fa.failed", userId);
  if (kind === "recovery") {
    const { rows } = await db.query(
      "SELECT COUNT(*)::int AS left FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL",
      [userId],
    );
    await logAdminAction(req, "auth.2fa.recovery_used", userId, { left: rows[0].left });
    notifyTwoFactor(userId, "Code de secours utilisé", `Un code de secours a été utilisé sur votre compte. Codes restants : ${rows[0].left}.`);
  }
  return Boolean(kind);
};

const inTransaction = async (work) => {
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

const readChallenge = (req, res, next) => {
  req.challenge = verifyStepToken("login", req.body.challenge);
  if (!req.challenge)
    return res.status(401).json({ error: "Connexion expirée, saisissez à nouveau votre mot de passe.", code: "CHALLENGE_EXPIRED" });
  next();
};

const stepToken = str(1000, "Champs requis.").min(1, "Champs requis.");

router.post("/2fa/verify", validate({ body: { challenge: stepToken, code: twoFactorCode } }), readChallenge, twoFactorLimiter, async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT ${LOGIN_FIELDS} FROM users WHERE id = $1`, [req.challenge.sub]);
    const user = openRow(rows[0], USER_FIELDS);
    if (!user?.two_factor || user.token_version !== req.challenge.tv)
      return res.status(401).json({ error: "Connexion expirée, saisissez à nouveau votre mot de passe.", code: "CHALLENGE_EXPIRED" });
    if (!(await checkCode(req, user.id, req.body.code)))
      return res.status(401).json({ error: WRONG_CODE });
    return await completeLogin(req, res, user);
  } catch (err) {
    console.error("ERREUR /auth/2fa/verify:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Nothing is saved yet: the new key travels in a signed token until a code
// confirms it, so the current app keeps working if the user stops here.
router.post("/2fa/setup", auth, requirePermission("user:edit", "user"), validate({ body: { password: str(LIMITS.password, "Mot de passe requis.").min(1, "Mot de passe requis."), code: twoFactorCode.optional() } }), twoFactorLimiter, async (req, res) => {
  try {
    const { rows } = await db.query("SELECT password FROM users WHERE id = $1", [req.user.id]);
    if (!(await bcrypt.compare(req.body.password, rows[0].password)))
      return res.status(400).json({ error: "Mot de passe incorrect." });
    if (req.user.two_factor) {
      if (!req.body.code) return res.status(400).json({ error: TOTP_REQUIRED });
      if (!(await checkCode(req, req.user.id, req.body.code))) return res.status(400).json({ error: WRONG_CODE });
    }
    const secret = twoFactor.generateSecret();
    res.set("Cache-Control", "no-store");
    res.json({
      secret,
      otpauth_url: twoFactor.otpauthUrl(secret, req.user.ref),
      setup: signStepToken("setup", req.user, { ttl: "15m", secret }),
    });
  } catch (err) {
    console.error("ERREUR /auth/2fa/setup:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/2fa/enable", auth, requirePermission("user:edit", "user"), validate({ body: { setup: stepToken, code: twoFactorCode } }), twoFactorLimiter, async (req, res) => {
  try {
    const setup = verifyStepToken("setup", req.body.setup);
    if (!setup || setup.sub !== req.user.id || setup.tv !== req.user.token_version)
      return res.status(400).json({ error: "Activation expirée, recommencez.", code: "SETUP_EXPIRED" });
    const step = twoFactor.matchingStep(setup.secret, req.body.code.replace(/\s/g, ""));
    if (step === null) return res.status(400).json({ error: "Code incorrect. Vérifiez l'heure de votre téléphone." });

    // Every other device signs in again, with a code this time.
    const { codes, tokenVersion } = await inTransaction(async (client) => {
      const { tokenVersion } = await revokeUserSessions(req.user.id, "2fa_enabled", { client });
      return { codes: await twoFactor.enable(client, req.user.id, setup.secret, step), tokenVersion };
    });
    disconnectUser(req.app.get("io"), req.user.id, "2fa_enabled", false);
    await logAdminAction(req, "auth.2fa.enabled", req.user.id);
    notifyTwoFactor(req.user.id, "Double authentification activée", "Un code sera demandé à chaque connexion.");
    return await issueSession(req, res, { ...req.user, two_factor: true, token_version: tokenVersion }, {
      twoFactor: true,
      extra: { recovery_codes: codes },
    });
  } catch (err) {
    console.error("ERREUR /auth/2fa/enable:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Before a sensitive action (#131): see middleware/requireFreshCode.js.
router.post("/2fa/step-up", auth, requirePermission("user:edit", "user"), validate({ body: { code: twoFactorCode } }), twoFactorLimiter, async (req, res) => {
  try {
    if (!(await checkCode(req, req.user.id, req.body.code))) return res.status(400).json({ error: WRONG_CODE });
    await markTwoFactor(req.user.sid);
    res.json({ message: "Identité confirmée." });
  } catch (err) {
    console.error("ERREUR /auth/2fa/step-up:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/2fa/recovery-codes", auth, requirePermission("user:edit", "user"), validate({ body: { code: twoFactorCode } }), twoFactorLimiter, async (req, res) => {
  try {
    if (!(await checkCode(req, req.user.id, req.body.code))) return res.status(400).json({ error: WRONG_CODE });
    const codes = await inTransaction((client) => twoFactor.replaceRecoveryCodes(client, req.user.id));
    await logAdminAction(req, "auth.2fa.recovery_codes", req.user.id);
    notifyTwoFactor(req.user.id, "Codes de secours remplacés", "Vos anciens codes de secours ne fonctionnent plus.");
    res.set("Cache-Control", "no-store");
    res.json({ recovery_codes: codes });
  } catch (err) {
    console.error("ERREUR /auth/2fa/recovery-codes:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/2fa/disable", auth, requirePermission("user:edit", "user"), validate({ body: { code: twoFactorCode } }), twoFactorLimiter, async (req, res) => {
  if (needsTwoFactor({ role: req.user.role, two_factor: false }))
    return res.status(403).json({ error: "La double authentification est obligatoire pour votre rôle." });
  try {
    if (!(await checkCode(req, req.user.id, req.body.code))) return res.status(400).json({ error: WRONG_CODE });
    await inTransaction((client) => twoFactor.disable(client, req.user.id));
    invalidateUserCache(req.user.id);
    await logAdminAction(req, "auth.2fa.disabled", req.user.id);
    notifyTwoFactor(req.user.id, "Double authentification désactivée", "Votre mot de passe suffit de nouveau pour vous connecter. Si ce n'était pas vous, changez-le.");
    res.json({ user: publicUser({ ...req.user, two_factor: false }) });
  } catch (err) {
    console.error("ERREUR /auth/2fa/disable:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/refresh", async (req, res) => {
  if (!checkOrigin(req))
    return res.status(403).json({ error: "Origine non autorisée." });

  const refreshToken = getRefreshCookie(req);
  const csrfToken = req.get("x-csrf-token");
  if (!refreshToken)
    return res.status(401).json({ error: "Session absente." });
  if (!csrfToken)
    return res.status(403).json({ error: "Jeton CSRF manquant." });

  try {
    const result = await rotateSession({
      refreshToken,
      csrfToken,
      req,
      io: req.app.get("io"),
    });

    if (result.error) {
      if (result.error === "csrf")
        return res.status(403).json({ error: "Jeton CSRF invalide." });
      res.clearCookie(REFRESH_COOKIE_NAME, clearCookieOptions());
      return res.status(401).json({ error: "Session expirée ou invalide." });
    }

    if (result.refreshToken)
      res.cookie(
        REFRESH_COOKIE_NAME,
        result.refreshToken,
        cookieOptions(),
      );
    res.set("Cache-Control", "no-store");
    return res.json({
      token: signAccessToken({
        id: result.user.id,
        session_id: result.sessionId,
        token_version: result.tokenVersion,
      }),
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      user: publicUser(result.user),
    });
  } catch (err) {
    console.error("ERREUR /auth/refresh:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/logout", async (req, res) => {
  if (!checkOrigin(req))
    return res.status(403).json({ error: "Origine non autorisée." });

  try {
    const refreshToken = getRefreshCookie(req);
    const csrfToken = req.get("x-csrf-token");
    if (refreshToken && csrfToken) {
      await revokeSessionByRefreshToken({
        refreshToken,
        csrfToken,
        reason: "logout",
        io: req.app.get("io"),
      });
    }
  } catch (err) {
    console.error("ERREUR /auth/logout:", err.message);
  }
  res.clearCookie(REFRESH_COOKIE_NAME, clearCookieOptions());
  return res.status(204).end();
});

router.post("/logout-all", auth, requirePermission("user:edit", "user"), async (req, res) => {
  try {
    await revokeAllForUser(
      req.user.id,
      "logout_all",
      req.app.get("io"),
    );
    await db.query("DELETE FROM push_subscriptions WHERE user_id = $1", [req.user.id]);
  } catch (err) {
    console.error("ERREUR /auth/logout-all:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
  res.clearCookie(REFRESH_COOKIE_NAME, clearCookieOptions());
  return res.status(204).end();
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get("/sessions", auth, requirePermission("user:read", "user"), async (req, res) => {
  try {
    const sessions = await listSessions(req.user.id, req.user.sid);
    res.set("Cache-Control", "no-store");
    return res.json(sessions);
  } catch (err) {
    console.error("ERREUR GET /auth/sessions:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
});

router.delete("/sessions/:id", auth, requirePermission("user:edit", "user"), async (req, res) => {
  if (!UUID_PATTERN.test(req.params.id))
    return res.status(404).json({ error: "Session introuvable." });

  try {
    const revoked = await revokeOwnedSession(
      req.user.id,
      req.params.id,
      req.app.get("io"),
    );
    if (!revoked)
      return res.status(404).json({ error: "Session introuvable." });
    if (req.params.id === req.user.sid)
      res.clearCookie(REFRESH_COOKIE_NAME, clearCookieOptions());
    return res.status(204).end();
  } catch (err) {
    console.error("ERREUR DELETE /auth/sessions:", err.message);
    return res.status(500).json({ error: "Erreur serveur." });
  }
});

const forgotPasswordLimiter = limiter({
  name: "forgot-password",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 4,
  message: { error: "Trop de tentatives, merci de réessayer dans 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
});

router.post("/forgot-password/send-email", validate({ body: { email: recoveryEmail("Adresse email requise.") } }), forgotPasswordLimiter, async (req, res) => {
  const { email } = req.body;

  try {
    const { rows } = await db.query(
      "SELECT id, email, prenom, pseudo FROM users WHERE email_lookup=$1",
      [emailLookup(email)],
    );

    // Answered now: waiting for the mail server would reveal the account (M-02).
    res.json(genericForgotPasswordResponse);
    if (!rows.length) return;

    const user = openRow(rows[0], USER_FIELDS);
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashResetToken(token);

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",
      [user.id],
    );

    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '5 minutes')",
      [user.id, tokenHash],
    );

    await sendPasswordResetEmail({ user, token });
  } catch (err) {
    console.error("ERREUR /auth/forgot-password:", err);
    if (!res.headersSent) res.status(500).json({ error: "Erreur serveur." });
  }
});

// Public profile by ref
router.get("/user/:ref", auth, requirePermission("user:read", "user"), validate({ params: { ref: text(LIMITS.ref).toUpperCase() } }), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, ref, nom, prenom, pseudo, role, avatar,
              EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $2 AND b.blocked_id = users.id) AS blocked
       FROM users WHERE ref=$1 AND deactivated_at IS NULL`,
      [req.params.ref, req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Utilisateur introuvable." });
    res.json(openRow(rows[0], USER_FIELDS));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Generate a 6-character alphanumeric reset code
const generateResetCode = () =>
  Array.from({ length: 6 }, () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return chars[crypto.randomInt(chars.length)];
  }).join("");

// Forgot password — step 1: request a reset code (fake-eye push notification)
router.post("/forgot-password", validate({ body: { email: recoveryEmail("Email requis.") } }), forgotPasswordLimiter, async (req, res) => {
  const { email } = req.body;

  try {
    const { rows } = await db.query(
      "SELECT id, ref, prenom FROM users WHERE email_lookup=$1",
      [emailLookup(email)],
    );

    res.json({ message: "Si un compte existe, un code vous sera envoyé." });
    if (!rows.length) return;

    const user = openRow(rows[0], USER_FIELDS);
    const code = generateResetCode();
    const codeHash = hashResetToken(code);

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",
      [user.id],
    );
    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')",
      [user.id, codeHash],
    );

    sendPushToUser(user.id, {
      title: "Code de réinitialisation",
      body: `Votre code: ${code}`,
      tag: `reset-${user.id}`,
      type: "reset-code",
    }).catch((err) => console.error("sendPushToUser error (auth):", err?.message));
  } catch (err) {
    console.error("forgot-password error:", err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: "Erreur serveur." });
  }
});

// Forgot password — step 2: verify the 6-character code
// The email-keyed limiter stops code guessing on one account; this one stops
// a single client from cycling through many emails (M-04).
const verifyCodeIpLimiter = limiter({
  name: "verify-code-ip",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 20,
});

const verifyCodeLimiter = limiter({
  name: "verify-code-email",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 6,
  message: { error: "Trop de tentatives, merci de réessayer dans 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.body.email,
});

const CODE_REQUIRED = "Email et code requis.";
const verifyCodeBody = { email: recoveryEmail(CODE_REQUIRED), code: text(20, CODE_REQUIRED).toUpperCase() };

router.post("/forgot-password/verify-code", validate({ body: verifyCodeBody }), verifyCodeIpLimiter, verifyCodeLimiter, async (req, res) => {
  const { email, code } = req.body;

  try {
    const { rows: users } = await db.query(
      "SELECT id FROM users WHERE email_lookup=$1",
      [emailLookup(email)],
    );
    // Unknown email and wrong code get the same answer (M-02).
    const userId = users[0]?.id ?? null;
    const codeHash = hashResetToken(code);

    const { rows: tokens } = await db.query(
      `SELECT id FROM password_reset_tokens
       WHERE user_id=$1 AND token=$2 AND used_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [userId, codeHash],
    );

    if (!tokens.length)
      return res.status(400).json({ error: "Code invalide ou expiré." });

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE id=$1",
      [tokens[0].id],
    );

    const resetToken = crypto.randomBytes(32).toString("hex");
    const resetTokenHash = hashResetToken(resetToken);

    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')",
      [userId, resetTokenHash],
    );

    res.json({ token: resetToken, message: "Code valide. Vous pouvez réinitialiser votre mot de passe." });
  } catch (err) {
    console.error("forgot-password/verify-code error:", err?.message || err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/reset-password/:token", validate({ params: { token: str(200) } }), async (req, res) => {
  const { token } = req.params;

  try {
    const { rows } = await db.query(
      `SELECT id FROM password_reset_tokens
       WHERE token=$1 AND used_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [hashResetToken(token)],
    );

    if (!rows.length)
      return res.status(400).json({ error: "Lien invalide ou expiré." });

    res.json({ valid: true });
  } catch (err) {
    console.error("ERREUR /auth/reset-password/:token:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const RESET_REQUIRED = "Token et mot de passe requis.";
const resetBody = { token: text(200, RESET_REQUIRED), newPassword: newPassword(RESET_REQUIRED) };

router.post("/reset-password", resetPasswordLimiter, validate({ body: resetBody }), async (req, res) => {
  const { token, newPassword } = req.body;

  try {
    const tokenHash = hashResetToken(token);
    const { rows } = await db.query(
      `SELECT prt.id, prt.user_id
       FROM password_reset_tokens prt
       WHERE prt.token=$1 AND prt.used_at IS NULL AND prt.expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );

    if (!rows.length)
      return res.status(400).json({ error: "Lien invalide ou expiré." });

    const resetToken = rows[0];
    const hash = await bcrypt.hash(newPassword, 10);

    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE users SET password=$1, token_version = token_version + 1 WHERE id=$2",
        [hash, resetToken.user_id],
      );
      await revokeUserSessions(resetToken.user_id, "password_reset", {
        client,
        bumpVersion: false,
      });
      await client.query(
        `UPDATE password_reset_tokens
         SET used_at=NOW()
         WHERE user_id=$1 AND used_at IS NULL`,
        [resetToken.user_id],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    disconnectUser(
      req.app.get("io"),
      resetToken.user_id,
      "password_reset",
    );

    sendPushToUser(resetToken.user_id, {
      title: "Mot de passe modifié",
      body: "Votre mot de passe HEI STDhub a été réinitialisé avec succès.",
      tag: "password-reset",
      url: "/login",
    }).catch(() => {});

    res.json({ message: "Mot de passe réinitialisé." });
  } catch (err) {
    console.error("ERREUR /auth/reset-password:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/me", auth, requirePermission("user:read", "user"), async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, ref, nom, prenom, email, pseudo, role, ues, avatar, deletion_at, ${twoFactor.twoFactorColumn("users")}
       FROM users WHERE id=$1`,
      [req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Introuvable." });
    res.json(openRow(rows[0], USER_FIELDS));
  } catch (err) {
    console.error("ERREUR /auth/me:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/verify-invite", validate({ body: { code: text(LIMITS.inviteCode, "Code requis.") } }), async (req, res) => {
  const { code } = req.body;
  try {
    const { rows } = await db.query(
      `SELECT role FROM invitations WHERE code=$1 AND use_count < max_uses AND expires_at > NOW()`,
      [codeLookup(code)],
    );
    if (!rows.length)
      return res.status(400).json({ error: "Code invalide ou expiré." });
    res.json({ role: rows[0].role });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/profile", auth, requirePermission("user:edit", "user"), validate({ body: { pseudo: text(LIMITS.pseudo, "Pseudo requis.") } }), async (req, res) => {
  const { pseudo } = req.body;
  try {
    const existing = await db.query(
      "SELECT id FROM users WHERE pseudo=$1 AND id!=$2",
      [pseudo, req.user.id],
    );
    if (existing.rows.length)
      return res.status(409).json({ error: "Pseudo déjà pris." });

    const { rows } = await db.query(
      `UPDATE users SET pseudo=$1 WHERE id=$2
       RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, ${twoFactor.twoFactorColumn("users")}`,
      [pseudo, req.user.id],
    );
    invalidateUserCache(req.user.id);
    res.json(openRow(rows[0], USER_FIELDS));
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/password", auth, requirePermission("user:edit", "user"), validate({ body: { current: str(LIMITS.password, "Champs requis.").min(1, "Champs requis."), newPassword: newPassword("Champs requis.") } }), async (req, res) => {
  const { current, newPassword } = req.body;
  try {
    const { rows } = await db.query("SELECT password FROM users WHERE id=$1", [
      req.user.id,
    ]);
    if (!rows.length)
      return res.status(404).json({ error: "Utilisateur introuvable." });
    if (!(await bcrypt.compare(current, rows[0].password)))
      return res.status(401).json({ error: "Mot de passe actuel incorrect." });
    if (newPassword === current)
      return res.status(400).json({ error: "Le nouveau mot de passe doit être différent." });
    const hash = await bcrypt.hash(newPassword, 10);
    const client = await db.pool.connect();
    let user;
    let session;
    try {
      await client.query("BEGIN");
      const { rows: updated } = await client.query(
        `UPDATE users SET password=$1, must_change_password = FALSE,
                token_version = token_version + 1 WHERE id=$2
         RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, token_version, ${twoFactor.twoFactorColumn("users")}`,
        [hash, req.user.id],
      );
      user = openRow(updated[0], USER_FIELDS);
      await revokeUserSessions(user.id, "password_change", {
        client,
        bumpVersion: false,
      });
      session = await createSession({
        user,
        req,
        client,
        io: req.app.get("io"),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, cookieOptions());
    rememberDevice(req, res, user);
    res.set("Cache-Control", "no-store");
    disconnectUser(
      req.app.get("io"),
      user.id,
      "password_change",
      false,
    );
    res.json({
      message: "Mot de passe mis à jour.",
      token: signAccessToken({
        id: user.id,
        session_id: session.id,
        token_version: user.token_version,
      }),
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      csrf_token: session.csrfToken,
      user: publicUser(user),
    });
  } catch (err) {
    console.error("ERREUR /auth/password:", err.message);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Avatar upload via Cloudinary (or local disk outside production)
router.patch("/avatar", auth, requirePermission("user:edit", "user"), storage.avatar(), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Fichier requis." });
  try {
    const { url } = await storage.saveFile(req.file, "avatars");
    const { rows } = await db.query(
      `UPDATE users SET avatar=$1 WHERE id=$2
       RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, ${twoFactor.twoFactorColumn("users")}`,
      [url.startsWith("/") ? `${req.protocol}://${req.get("host")}${url}` : url, req.user.id],
    );
    invalidateUserCache(req.user.id);
    res.json(openRow(rows[0], USER_FIELDS));
  } catch (err) {
    console.error("Avatar save error:", err?.message || err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

module.exports = router;
