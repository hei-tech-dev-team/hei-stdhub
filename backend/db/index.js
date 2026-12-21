const { Pool } = require("pg");

const url = require("url");

const POOL_MAX = parseInt(process.env.POOL_MAX || "10", 10);

// DATABASE_URL is validated at startup (services/config.js): no hardcoded
// user, database or host fallback.
const makePool = () => {
  const conn = process.env.DATABASE_URL || "";
  const parsed = new url.URL(conn);
  const params = {
    host: decodeURIComponent(parsed.searchParams.get("host") || parsed.hostname),
    port: Number(parsed.port || 5432),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ""),
    max: POOL_MAX,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
  // Neon: TLS with certificate verification (H-10, #144), SCRAM channel
  // binding when the URL asks for it. Local databases use no sslmode.
  const sslmode = parsed.searchParams.get("sslmode");
  if (sslmode && sslmode !== "disable") params.ssl = { rejectUnauthorized: true };
  if (parsed.searchParams.get("channel_binding") === "require") params.enableChannelBinding = true;
  return new Pool(params);
};

const pool = makePool();

pool.on("error", (err) => {
  console.error("PG pool error:", err);
});

// The schema lives in db/schema.sql only: the API never changes it at startup.

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
