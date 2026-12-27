const express = require("express");
const cors = require("cors");
const compression = require("compression");
const helmet = require("helmet");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");
require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });
const { warnOrExitOnLeakedSecrets } = require("./services/leakedSecrets");
const { limiter } = require("./services/rateLimit");
const { getNotices, passesMaintenance, closedDuringMaintenance } = require("./services/siteNotices");
const { verifyAccessToken } = require("./services/tokenAuth");
const { can } = require("../shared/permissions");
const { LIMITS } = require("../shared/limits");
const webpush = require("web-push");
const clientIp = require("./middleware/clientIp");
const requestId = require("./middleware/requestId");

const { startMessagePurgeJob } = require("./services/messagePurgeJob");
const { startSessionCleanupJob } = require("./services/sessionCleanupJob");
const { startAccountDeletionJob } = require("./services/accountDeletion");
const { startNeonQuotaJob } = require("./services/neonQuotaJob");
const { warnIfSeedAccountsPresent } = require("./services/securityChecks");

// Refuse to boot in production while a credential exposed in git history is
// still configured. Development only warns: local `.env` files are expected,
// but they must be rotated too before they can be used to deploy (#127).
warnOrExitOnLeakedSecrets();

// Validate the configuration before anything connects or listens.
const configErrors = require("./services/config").validateConfig();
if (configErrors.length > 0) {
  console.error(`Invalid configuration:\n- ${configErrors.join("\n- ")}`);
  process.exit(1);
}

webpush.setVapidDetails(
  "mailto:hei@stdhub.app",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY,
);

const app = express();
app.set("trust proxy", 1);
app.use(requestId);
app.use(clientIp);

const server = http.createServer(app);

const REQUEST_TIMEOUT = parseInt(process.env.REQUEST_TIMEOUT || "30000", 10);
server.timeout = REQUEST_TIMEOUT;

app.use((req, res, next) => {
  req.socket.setTimeout(REQUEST_TIMEOUT);
  if (req.socket.listenerCount("timeout") === 0) {
    req.socket.on("timeout", () => {
      if (!res.headersSent) res.status(503).json({ error: "Requête expirée." });
    });
  }
  next();
});

// Rate limiting — disabled during tests
const loginLimiter = limiter({
  name: "auth-ip",
  windowMs: 5 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 10000 : 20,
  message: { error: "Trop de tentatives, merci de réessayer dans 5 minutes." },
});

// Allowed browser origins come from the environment only: CLIENT_URL plus the
// optional comma-separated CORS_ORIGINS. Localhost is never allowed in production.
const corsOrigins = [
  process.env.CLIENT_URL,
  ...(process.env.CORS_ORIGINS || "").split(","),
  ...(process.env.NODE_ENV === "production" ? [] : ["http://localhost:5173", "http://localhost:3000"]),
]
  .map((o) => o?.trim())
  .filter(Boolean);

// Socket.io setup — optimized for 1000+ concurrent connections
const io = new Server(server, {
  cors: {
    origin: corsOrigins,
    methods: ["GET", "POST"],
  },
  pingTimeout: parseInt(process.env.SOCKET_PING_TIMEOUT || "20000", 10),
  pingInterval: parseInt(process.env.SOCKET_PING_INTERVAL || "25000", 10),
  maxHttpBufferSize: parseInt(process.env.SOCKET_MAX_BUFFER || "1048576", 10), // 1MB
  perMessageDeflate: {
    threshold: parseInt(process.env.SOCKET_DEFLATE_THRESHOLD || "1024", 10), // only compress > 1KB
  },
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000, // recover sessions up to 2 minutes
  },
});

// Socket auth middleware — verify JWT on connection
io.use(async (socket, next) => {
  // Token only via handshake auth: query strings end up in proxy/access logs (L3).
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("Token manquant."));
  try {
    const user = await verifyAccessToken(token);
    if (!user) return next(new Error("Token invalide."));
    if (user.deletion_at) return next(new Error("Compte en attente de suppression."));
    if (!passesMaintenance(user) && (await getNotices()).maintenance) return next(new Error("Maintenance en cours."));
    socket.user = user;
    next();
  } catch {
    next(new Error("Token invalide."));
  }
});

// Middleware stack
app.use(
  helmet({
    // The SPA on another origin displays images served from /uploads.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);
app.use(compression());

app.use(
  cors({
    origin: corsOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
    exposedHeaders: ["X-Request-Id"],
    credentials: true,
    maxAge: 600,
  }),
);
// Uploads go through multer, so JSON and form bodies stay small (#140).
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(
  "/uploads",
  express.static(path.join(__dirname, "uploads"), {
    maxAge: "7d",
    setHeaders: (res, filePath) => {
      // Never let the browser sniff or render user uploads as active content.
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      if (!/\.(jpe?g|png|gif|webp)$/i.test(filePath)) {
        res.setHeader("Content-Disposition", "attachment");
      }
    },
  }),
);

// Route registration
app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/register", loginLimiter);
app.use("/api/auth/reset-password", loginLimiter);
app.use(["/api/auth/register", "/api/auth/forgot-password", "/api/auth/reset-password"], closedDuringMaintenance);
app.use("/api/suggestions", require("./routes/suggestions"));
app.use("/api/auth", require("./routes/auth"));
app.use("/api/supports", require("./routes/supports"));
app.use("/api/messages", require("./routes/messages"));
app.use("/api/push", require("./routes/push"));
app.use("/api/pings", require("./routes/pings"));
app.use("/api/custom-ues", require("./routes/custom-ues"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/reports", require("./routes/reports"));
app.use("/api/moderation", require("./routes/moderation"));
app.use("/api/dev/reports", require("./routes/devReports"));
app.use("/api/dev/audit", require("./routes/devAudit"));
app.use("/api/dev/moderation", require("./routes/devModeration"));
app.use("/api/dev/site", require("./routes/devSite"));
app.use("/api/dev/status", require("./routes/devStatus"));
app.use("/api/dev/users", require("./routes/devUsers"));
app.use("/api/posts", require("./routes/post"));
app.use("/api/account", require("./routes/account"));

// Health check endpoint
app.get("/api/health", (req, res) =>
  res.json({ status: "ok", time: new Date() }),
);

// Public: the login page shows the notices too.
app.get("/api/site", async (_req, res) => {
  res.set("Cache-Control", "no-store").json(await getNotices());
});

// Expose VAPID public key for push subscriptions
app.get("/api/push/vapid-key", (req, res) =>
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY }),
);

app.use((req, res) => res.status(404).json({ error: "Route introuvable." }));
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400 && "body" in err)) {
    return res.status(400).json({ error: "JSON malformé." });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Requête trop volumineuse." });
  }
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ error: "Fichier trop volumineux." });
  }
  if (err.name === "MulterError") {
    return res.status(400).json({ error: err.message });
  }
  console.error(`[${req.id}] Unhandled error:`, err);
  res.status(500).json({ error: "Erreur serveur." });
});

// Socket.io event handlers — optimized for scale
const onlineUsers = new Map();
const MAX_ONLINE_USERS = parseInt(process.env.MAX_ONLINE_USERS || "5000", 10);

const BDE_STATUSES = new Set(["recu", "accepte", "a_discuter", "refuse"]);
const toId = (value) => (isUuid(value) ? value : null);

// Per-socket flood protection: at most SOCKET_RATE_MAX events per window.
const SOCKET_RATE_WINDOW_MS = 10 * 1000;
const SOCKET_RATE_MAX = parseInt(process.env.SOCKET_RATE_MAX || "60", 10);

io.on("connection", (socket) => {
  let windowStart = Date.now();
  let eventCount = 0;
  socket.use((packet, next) => {
    const now = Date.now();
    if (now - windowStart > SOCKET_RATE_WINDOW_MS) {
      windowStart = now;
      eventCount = 0;
    }
    eventCount += 1;
    if (eventCount > SOCKET_RATE_MAX) {
      if (eventCount === SOCKET_RATE_MAX + 1) {
        console.warn(`[socket ${socket.id}] rate limit exceeded (user ${socket.user?.id})`);
        socket.emit("error", { message: "Trop d'événements, ralentissez." });
      }
      return; // drop the event
    }
    next();
  });

  socket.join(`session:${socket.user.sid}`);
  socket.join(`user:${socket.user.id}`);

  const authTimer = setTimeout(() => {
    socket.emit("auth:expired");
    socket.disconnect(true);
  }, Math.max(socket.user.exp * 1000 - Date.now(), 0));

  socket.on("user:join", (clientUserId) => {
    if (onlineUsers.size >= MAX_ONLINE_USERS) {
      socket.emit("error", { message: "Serveur saturé." });
      return;
    }

    // Bind the room to the authenticated identity, never to client input.
    const userId = socket.user?.id;
    if (!userId) {
      console.warn(`[socket ${socket.id}] user:join ignored: unauthenticated socket`);
      return;
    }
    if (clientUserId != null && String(clientUserId) !== String(userId)) {
      console.warn(
        `[socket ${socket.id}] user:join id mismatch (client=${clientUserId}, auth=${userId}), using authenticated id`,
      );
    }

    onlineUsers.set(userId, socket.id);
    socket.userId = userId;
    socket.join(`user:${userId}`);
    socket.join("global-chat");
    if (can(socket.user, "user:list", "user")) socket.join("user-admins");

    // Broadcast to others only (not to self). Developers are visible members (#131).
    socket.broadcast.emit("user:online", userId);
  });

  socket.on("dev:join", () => {
    if (can(socket.user, "report:manage", "report")) {
      socket.join("developers");
    }
  });

  // Chat messages are only sent through the REST API (POST /api/messages),
  // which validates, filters, persists and then broadcasts them. The former
  // "message:global" / "message:private" socket handlers relayed arbitrary
  // client objects (forged sender_pseudo/sender_id, unbounded size) and have
  // been removed on purpose (audit H5).

  socket.on("message:seen", (payload) => {
    const messageId = toId(payload?.messageId);
    const senderId = toId(payload?.senderId);
    if (!socket.userId || !messageId || !senderId) return;
    io.to(`user:${senderId}`).emit("message:seen", { messageId, readerId: socket.userId });
  });

  socket.on("typing:started", (payload) => {
    if (!socket.userId) return;
    if (payload?.isGlobal) {
      socket.to("global-chat").emit("typing:started", { userId: socket.userId, pseudo: socket.user.pseudo });
      return;
    }
    const contactId = toId(payload?.contactId);
    if (!contactId) return;
    io.to(`user:${contactId}`).emit("typing:started", { userId: socket.userId, pseudo: socket.user.pseudo });
  });

  socket.on("typing:stopped", (payload) => {
    if (!socket.userId) return;
    if (payload?.isGlobal) {
      socket.to("global-chat").emit("typing:stopped", { userId: socket.userId });
      return;
    }
    const contactId = toId(payload?.contactId);
    if (!contactId) return;
    io.to(`user:${contactId}`).emit("typing:stopped", { userId: socket.userId });
  });

  // BDE Kanban: only BDE members may join the room or broadcast to it.
  // The decision comes from the shared RBAC model (shared/permissions.js).
  const canBde = (action) => can(socket.user, action, "bde");

  socket.on("bde:join", () => {
    if (!canBde("bde:kanban:join")) {
      socket.emit("error", { message: "Accès réservé au BDE." });
      return;
    }
    socket.join("bde");
  });

  socket.on("bde:drag-start", (payload) => {
    const suggestionId = toId(payload?.suggestionId);
    if (!canBde("bde:kanban:update") || !suggestionId) return;
    socket.to("bde").emit("bde:drag-start", { suggestionId, bySocket: socket.id });
  });

  socket.on("bde:drag-over", (payload) => {
    const columnId = payload?.columnId;
    if (!canBde("bde:kanban:update") || !BDE_STATUSES.has(columnId)) return;
    socket.to("bde").emit("bde:drag-over", { columnId, bySocket: socket.id });
  });

  socket.on("bde:drag-end", () => {
    if (!canBde("bde:kanban:update")) return;
    socket.to("bde").emit("bde:drag-end", { bySocket: socket.id });
  });

  socket.on("bde:update", (payload) => {
    const id = toId(payload?.id);
    const statut = payload?.statut;
    const justification =
      typeof payload?.justification === "string"
        ? payload.justification.slice(0, LIMITS.justification)
        : null;
    if (!canBde("bde:kanban:update") || !id || !BDE_STATUSES.has(statut)) return;
    socket.to("bde").emit("bde:update", { id, statut, justification });
  });

  socket.on("disconnect", () => {
    clearTimeout(authTimer);
    if (socket.userId) {
      onlineUsers.delete(socket.userId);
      socket.broadcast.emit("user:offline", socket.userId);
    }
  });
});

app.set("io", io);

const { pool } = require("./db");
const { isUuid } = require("./services/ids");


startMessagePurgeJob(io);
startSessionCleanupJob();
startAccountDeletionJob();
startNeonQuotaJob();

const PORT = process.env.PORT || 3001;
if (require.main === module) {
  const httpServer = server.listen(PORT, () =>
    console.log(`HEI STDhub API → http://localhost:${PORT}`),
  );
  warnIfSeedAccountsPresent();

  // Graceful shutdown
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully...`);
    httpServer.close(() => {
      pool.end().then(() => {
        console.log("DB pool closed.");
        process.exit(0);
      }).catch(() => process.exit(1));
    });
    setTimeout(() => process.exit(1), 10000);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

module.exports = app;
