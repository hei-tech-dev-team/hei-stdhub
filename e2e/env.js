import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadRootEnv() {
  const file = path.join(ROOT, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

loadRootEnv();

if (process.env.NODE_ENV === "production") {
  throw new Error("E2E tests must not run in production.");
}

// Generated for each run: a private key never belongs in the repository, even for tests.
const vapid = createRequire(path.join(ROOT, "backend", "package.json"))("web-push").generateVAPIDKeys();

const defaults = {
  NODE_ENV: "test",
  CLIENT_URL: "http://localhost:5173",
  JWT_SECRET: "e2e-only-jwt-secret-0123456789abcdef0123456789",
  DATA_KEY: Buffer.alloc(32, 0x42).toString("base64"),
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
};

for (const [key, value] of Object.entries(defaults)) {
  if (!process.env[key]) process.env[key] = value;
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run the E2E suite.");
}

export const E2E_ENV = { ...process.env };
