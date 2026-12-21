const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const { ipKeyGenerator } = require("express-rate-limit");
const { limiter } = require("../services/rateLimit");
const { logAdminAction } = require("../services/auditLog");
const db = require("../db");
const auth = require("../middleware/auth");
const requirePermission = require("../middleware/requirePermission");
const maxLength = require("../middleware/maxLength");

// Identity fields match the users columns; 128 caps the password hashed by bcrypt.
const IDENTITY_LIMITS = { ref: 20, nom: 100, prenom: 100, email: 150, pseudo: 50, password: 128 };
const { can } = require("../../shared/permissions");
const multer = require("multer");
const { sendPasswordResetEmail } = require("../services/mailer");
const { sendPushToUser } = require("../services/notificationService");
const { signAccessToken, verifyAccessToken } = require("../services/tokenAuth");
const {
  createSession,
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
  cookieOptions,
  clearCookieOptions,
} = require("../config/auth");

const SECURITY_QUESTIONS = [
  { key: "prev_school", question: "Quel est le nom de votre établissement précédent ?" },
  { key: "school_city", question: "Dans quelle ville se trouve votre école actuelle ?" },
  { key: "fav_prof", question: "Quel est le nom de votre professeur préféré ?" },
  { key: "fav_ue", question: "Quelle est votre matière/UE préférée ?" },
  { key: "career_goal", question: "Quel est votre objectif de carrière ?" },
  { key: "intern_company", question: "Dans quelle entreprise aimeriez-vous faire un stage ?" },
  { key: "mentor_name", question: "Qui est votre modèle ou mentor professionnel ?" },
  { key: "passion_hobby", question: "Quelle est votre passion en dehors des études ?" },
];

const capitalize = (str) =>
  str
    .trim()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

const useCloudinary =
  process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
  process.env.CLOUDINARY_API_KEY?.trim() &&
  process.env.CLOUDINARY_API_SECRET?.trim();

// Avatars: images only, extension derived from the validated MIME type (never
// from the client file name), so an uploaded .html/.svg can never be served.
const AVATAR_MIME_EXT = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const AVATAR_MAX_SIZE = 5 * 1024 * 1024;
const avatarFileFilter = (req, file, cb) => {
  if (AVATAR_MIME_EXT[file.mimetype]) return cb(null, true);
  const err = new Error("Format d'image non autorisé (JPG, PNG, WEBP ou GIF).");
  err.code = "AVATAR_BAD_TYPE";
  cb(err);
};
const avatarLimits = { fileSize: AVATAR_MAX_SIZE, files: 1 };

let avatarUpload;
if (useCloudinary) {
  const cloudinary = require("cloudinary");
  const CloudinaryStorage = require("multer-storage-cloudinary");
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  const avatarStorage = new CloudinaryStorage({
    cloudinary,
    params: {
      folder: "hei-stdhub/avatars",
      allowed_formats: ["jpg", "jpeg", "png", "webp"],
      transformation: [{ width: 200, height: 200, crop: "fill" }],
    },
  });
  avatarUpload = multer({
    storage: avatarStorage,
    fileFilter: avatarFileFilter,
    limits: avatarLimits,
  }).single("avatar");
} else {
  const UPLOAD_DIR = path.join(__dirname, "..", "uploads", "avatars");
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  avatarUpload = multer({
    storage: multer.diskStorage({
      destination: UPLOAD_DIR,
      filename: (req, file, cb) => {
        cb(null, crypto.randomBytes(16).toString("hex") + AVATAR_MIME_EXT[file.mimetype]);
      },
    }),
    fileFilter: avatarFileFilter,
    limits: avatarLimits,
  }).single("avatar");
}

const avatarUploadError = (err) => {
  if (err.code === "AVATAR_BAD_TYPE") return err.message;
  if (err.code === "LIMIT_FILE_SIZE") return "Image trop volumineuse (5 Mo max).";
  if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE")
    return "Une seule image est autorisée.";
  return "Upload de l'avatar impossible.";
};

const genericForgotPasswordResponse = {
  message: "Si un compte existe avec cet email, un lien de réinitialisation vous a été envoyé.",
};

const router = express.Router();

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

const issueSession = async (
  req,
  res,
  user,
  { status = 200, extra = {}, client } = {},
) => {
  const session = await createSession({
    user,
    req,
    client,
    io: req.app.get("io"),
  });
  res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, cookieOptions());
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
              token_version, must_change_password`;
const findLoginUser = async (identifier) => {
  const value = String(identifier || "").trim();
  if (!value) return null;
  const where = value.includes("@")
    ? ["lower(email) = lower($1)", value]
    : REF_FORMAT.test(value.toUpperCase())
      ? ["ref = $1", value.toUpperCase()]
      : ["lower(pseudo) = lower($1)", value];
  const { rows } = await db.query(`SELECT ${LOGIN_FIELDS} FROM users WHERE ${where[0]}`, [where[1]]);
  return rows[0] || null;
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
    req.loginUser = await findLoginUser(req.body?.ref);
    if (req.loginUser) return `user:${req.loginUser.id}`;
    return `unknown:${String(req.body?.ref || "").trim().toLowerCase() || clientKey(req)}`;
  },
  handler: async (req, res, next, options) => {
    if (req.rateLimit.used === options.limit + 1)
      await logAdminAction(req, "auth.login.locked", req.loginUser?.id ?? null, { identifier: String(req.body?.ref || "").slice(0, 150) });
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

const hashResetToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const resetPasswordLimiter = limiter({
  name: "reset-password",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 6,
  message: { error: "Trop de tentatives, Merci de reessayer dans 5 minutes." },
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

router.post("/register", maxLength(IDENTITY_LIMITS), async (req, res) => {
  const {
    ref,
    nom,
    prenom,
    email,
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
  if (!ref || !nom || !prenom || !email || !pseudo || (!password && !adminCreated))
    return res.status(400).json({ error: "Tous les champs sont requis." });
  if (!inviteCode && !adminUser)
    return res.status(400).json({ error: "Code d'invitation requis." });
  const temporaryPassword = adminCreated ? crypto.randomBytes(12).toString("base64url") : null;

  const refUpper = String(ref).trim().toUpperCase();
  const emailLower = String(email).trim().toLowerCase();

  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");

    let role;

    if (inviteCode) {
      // Le rôle effectif vient UNIQUEMENT du code, jamais du body client.
      const { rows } = await client.query(
        `SELECT * FROM invitations WHERE code = $1 FOR UPDATE`,
        [String(inviteCode).toUpperCase()],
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
      "SELECT id FROM users WHERE email=$1", [emailLower],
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
    const { rows } = await client.query(
      `INSERT INTO users (ref, nom, prenom, email, pseudo, password, role, ues, must_change_password)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
 RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, first_login, token_version`,
      [
        refUpper,
        capitalize(nom),
        capitalize(prenom),
        emailLower,
        capitalize(pseudo),
        hash,
        role,
        ues || [],
        adminCreated,
      ],
    );

    const newUser = rows[0];

    if (inviteCode) {
      // Consommation atomique dans la même transaction que l'INSERT user :
      // le SELECT ... FOR UPDATE ci-dessus a verrouillé la ligne, deux
      // inscriptions concurrentes sur un code max_uses=1 ne peuvent pas
      // toutes les deux passer.
      const consumed = await client.query(
        `UPDATE invitations
         SET use_count = use_count + 1, used_by = $1
         WHERE code = $2 AND use_count < max_uses AND expires_at > NOW()`,
        [newUser.id, String(inviteCode).toUpperCase()],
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

router.post("/login", maxLength({ ref: 150, password: 128 }), loginAccountLimiter, async (req, res) => {
  const { ref, password } = req.body;
  if (!ref || !password)
    return res.status(400).json({ error: "Identifiant et mot de passe requis." });

  try {
    await loginDelay(req.rateLimit?.used ?? 0);
    const user = req.loginUser;
    // Same message, status and bcrypt cost whether the account exists or not.
    const valid = await bcrypt.compare(String(password), user?.password || DUMMY_HASH);
    if (!user || !valid) {
      await logAdminAction(req, "auth.login.failed", user?.id ?? null, { identifier: String(ref).slice(0, 150) });
      return res.status(401).json({ error: "Identifiant ou mot de passe incorrect." });
    }

    const isFirstLogin = user.first_login;
    if (isFirstLogin) {
      await db.query("UPDATE users SET first_login = FALSE WHERE id = $1", [user.id]);
    }

    const access = {
      role: user.role,
      bde: user.role === "bde",
      admin: user.role === "admin",
      teacher: user.role === "teacher",
      developer: user.role === "developer",
    };

    return issueSession(req, res, user, {
      extra: {
        first_login: isFirstLogin,
        must_change_password: user.must_change_password,
        access,
      },
    });
  } catch (err) {
    console.error(err);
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
  message: { error: "Trop de tentatives, Merci de reessayer dans 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
});

router.post("/forgot-password/send-email", forgotPasswordLimiter, async (req, res) => {
  const email = req.body.email?.trim().toLowerCase();
  if (!email)
    return res.status(400).json({ error: "Adresse email requise." });
  if (email.length > 254)
    return res.status(400).json({ error: "Adresse email trop longue." });

  try {
    const { rows } = await db.query(
      "SELECT id, email, prenom, pseudo FROM users WHERE email=$1",
      [email],
    );

    if (!rows.length) return res.json(genericForgotPasswordResponse);

    const user = rows[0];
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashResetToken(token);

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",
      [user.id],
    );

    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '5 minutes')",
      [user.id, tokenHash],
    );

    await sendPasswordResetEmail({ user, token });

    res.json(genericForgotPasswordResponse);
  } catch (err) {
    console.error("ERREUR /auth/forgot-password:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

// Public profile by ref
router.get("/user/:ref", auth, requirePermission("user:read", "user"), async (req, res) => {
  try {
    const { rows } = await db.query(
      "SELECT id, ref, nom, prenom, pseudo, role, avatar FROM users WHERE ref=$1",
      [req.params.ref.toUpperCase()],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Utilisateur introuvable." });
    res.json(rows[0]);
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
router.post("/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const email = req.body.email?.trim().toLowerCase();
  if (!email)
    return res.status(400).json({ error: "Email requis." });

  try {
    const { rows } = await db.query(
      "SELECT id, ref, prenom FROM users WHERE email=$1",
      [email],
    );

    const generic = { message: "Si un compte existe, un code vous sera envoye." };
    if (!rows.length) return res.json(generic);

    const user = rows[0];
    const code = generateResetCode();
    const codeHash = hashResetToken(code);

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",
      [user.id],
    );
    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')",
      [user.id, codeHash],
    );

    sendPushToUser(user.id, {
      title: "Code de reinitialisation",
      body: `Votre code: ${code}`,
      tag: `reset-${user.id}`,
      type: "reset-code",
    }).catch((err) => console.error("sendPushToUser error (auth):", err?.message));

    res.json(generic);
  } catch (err) {
    console.error("forgot-password error:", err?.message || err);
    res.status(500).json({ error: "Erreur serveur." });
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
  message: { error: "Trop de tentatives, Merci de reessayer dans 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.body.email?.trim().toLowerCase() || clientKey(req),
});

router.post("/forgot-password/verify-code", verifyCodeIpLimiter, verifyCodeLimiter, async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code)
    return res.status(400).json({ error: "Email et code requis." });

  const sanitizedCode = code.trim().toUpperCase();

  try {
    const { rows: users } = await db.query(
      "SELECT id FROM users WHERE email=$1",
      [email.trim().toLowerCase()],
    );
    // Unknown email and wrong code get the same answer (M-02).
    const userId = users[0]?.id ?? null;
    const codeHash = hashResetToken(sanitizedCode);

    const { rows: tokens } = await db.query(
      `SELECT id FROM password_reset_tokens
       WHERE user_id=$1 AND token_hash=$2 AND used_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [userId, codeHash],
    );

    if (!tokens.length)
      return res.status(400).json({ error: "Code invalide ou expire." });

    await db.query(
      "UPDATE password_reset_tokens SET used_at=NOW() WHERE id=$1",
      [tokens[0].id],
    );

    const resetToken = crypto.randomBytes(32).toString("hex");
    const resetTokenHash = hashResetToken(resetToken);

    await db.query(
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')",
      [userId, resetTokenHash],
    );

    res.json({ token: resetToken, message: "Code valide. Vous pouvez reinitialiser votre mot de passe." });
  } catch (err) {
    console.error("forgot-password/verify-code error:", err?.message || err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.get("/reset-password/:token", async (req, res) => {
  const { token } = req.params;
  if (!token) return res.status(400).json({ error: "Token requis." });

  try {
    const { rows } = await db.query(
      `SELECT id FROM password_reset_tokens
       WHERE token_hash=$1 AND used_at IS NULL AND expires_at > NOW()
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

router.post("/reset-password", resetPasswordLimiter, maxLength({ token: 200, newPassword: 128 }), async (req, res) => {
  const { token, newPassword } = req.body;

  if (!token || !newPassword)
    return res.status(400).json({ error: "Token et mot de passe requis." });
  if (newPassword.length < 6)
    return res.status(400).json({ error: "Minimum 6 caractères." });

  try {
    const tokenHash = hashResetToken(token);
    const { rows } = await db.query(
      `SELECT prt.id, prt.user_id
       FROM password_reset_tokens prt
       WHERE prt.token_hash=$1 AND prt.used_at IS NULL AND prt.expires_at > NOW()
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
      `SELECT id, ref, nom, prenom, email, pseudo, role, ues, avatar
       FROM users WHERE id=$1`,
      [req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Introuvable." });
    res.json(rows[0]);
  } catch (err) {
    console.error("ERREUR /auth/me:", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.post("/verify-invite", async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: "Code requis." });
  try {
    const { rows } = await db.query(
      `SELECT * FROM invitations WHERE code=$1 AND use_count < max_uses AND expires_at > NOW()`,
      [code.toUpperCase()],
    );
    if (!rows.length)
      return res.status(400).json({ error: "Code invalide ou expiré." });
    res.json({ role: rows[0].role });
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/profile", auth, requirePermission("user:edit", "user"), maxLength({ pseudo: 50 }), async (req, res) => {
  const { pseudo } = req.body;
  if (!pseudo?.trim()) return res.status(400).json({ error: "Pseudo requis." });
  try {
    const existing = await db.query(
      "SELECT id FROM users WHERE pseudo=$1 AND id!=$2",
      [pseudo.trim(), req.user.id],
    );
    if (existing.rows.length)
      return res.status(409).json({ error: "Pseudo déjà pris." });

    const { rows } = await db.query(
      `UPDATE users SET pseudo=$1 WHERE id=$2
       RETURNING id, ref, nom, prenom, email, pseudo, role, avatar`,
      [pseudo.trim(), req.user.id],
    );
    invalidateUserCache(req.user.id);
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Erreur serveur." });
  }
});

router.patch("/password", auth, requirePermission("user:edit", "user"), maxLength({ current: 128, newPassword: 128 }), async (req, res) => {
  const { current, newPassword } = req.body;
  if (!current || !newPassword)
    return res.status(400).json({ error: "Champs requis." });
  if (newPassword.length < 6)
    return res.status(400).json({ error: "Minimum 6 caractères." });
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
         RETURNING id, ref, nom, prenom, email, pseudo, role, ues, avatar, token_version`,
        [hash, req.user.id],
      );
      user = updated[0];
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

// Avatar upload via Cloudinary (or local disk)
router.patch("/avatar", auth, requirePermission("user:edit", "user"), (req, res) => {
  avatarUpload(req, res, async (err) => {
    if (err) {
      if (!err.code) console.error("Avatar upload error:", err?.message || err);
      return res.status(400).json({ error: avatarUploadError(err) });
    }
    if (!req.file) return res.status(400).json({ error: "Fichier requis." });
    try {
      const avatarUrl = req.file.secure_url
        || (req.file.path ? `${req.protocol}://${req.get("host")}/uploads/avatars/${req.file.filename || req.file.originalname}` : null);
      if (!avatarUrl) return res.status(500).json({ error: "Upload échoué." });

      const { rows } = await db.query(
        `UPDATE users SET avatar=$1 WHERE id=$2
         RETURNING id, ref, nom, prenom, email, pseudo, role, avatar`,
        [avatarUrl, req.user.id],
      );
      invalidateUserCache(req.user.id);
      res.json(rows[0]);
    } catch (err) {
      console.error("Avatar save error:", err?.message || err);
      res.status(500).json({ error: "Erreur serveur." });
    }
  });
});

module.exports = router;
