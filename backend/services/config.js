// Startup configuration check (#189): the API refuses to boot on a missing or
// weak secret instead of falling back to defaults or generating keys at runtime.
const REQUIRED = ["DATABASE_URL", "JWT_SECRET", "CLIENT_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "DATA_KEY"];
const MIN_JWT_SECRET_BYTES = 32;

/** Returns the list of configuration errors; empty when the env is usable. */
function validateConfig(env = process.env) {
  const errors = REQUIRED.filter((k) => !env[k]?.trim()).map((k) => `${k} is required`);
  if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL))
    errors.push("DATABASE_URL must be a postgres:// or postgresql:// URL");
  if (
    env.NODE_ENV === "production" &&
    env.JWT_SECRET &&
    Buffer.byteLength(env.JWT_SECRET) < MIN_JWT_SECRET_BYTES
  )
    errors.push(`JWT_SECRET must be at least ${MIN_JWT_SECRET_BYTES} bytes in production`);
  // Encrypts personal data at rest (services/crypto.js): 32 random bytes, base64.
  if (env.DATA_KEY && Buffer.from(env.DATA_KEY, "base64").length !== 32)
    errors.push("DATA_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)");
  return errors;
}

module.exports = { validateConfig };
