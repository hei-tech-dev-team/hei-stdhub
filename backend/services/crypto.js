const crypto = require("crypto");

// Personal data at rest (#146): readable fields are encrypted with AES-256-GCM,
// fields only ever compared are stored as keyed HMACs. One DATA_KEY (32 bytes,
// base64) yields separate sub-keys, so a leaked lookup never helps decryption.
const VERSION = "v1";

let keys;
function subKeys() {
  if (keys) return keys;
  const master = Buffer.from(process.env.DATA_KEY || "", "base64");
  if (master.length !== 32) throw new Error("DATA_KEY must be 32 bytes, base64-encoded");
  const derive = (info) => Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), info, 32));
  keys = { encrypt: derive("hei-stdhub/encrypt/v1"), lookup: derive("hei-stdhub/lookup/v1") };
  return keys;
}

/** Encrypts a string; null and undefined pass through. */
function encrypt(value) {
  if (value === null || value === undefined) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", subKeys().encrypt, iv);
  const body = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Decrypts what encrypt() produced; throws on tampered or foreign data. */
function decrypt(value) {
  if (value === null || value === undefined) return value;
  const [version, payload] = String(value).split(":");
  if (version !== VERSION || !payload) throw new Error("Unreadable encrypted value");
  const raw = Buffer.from(payload, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", subKeys().encrypt, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

/** Deterministic keyed digest, for equality lookups and verify-only secrets. */
function lookup(value) {
  return crypto.createHmac("sha256", subKeys().lookup).update(String(value), "utf8").digest("hex");
}

/** Lookup key of an email: case and surrounding spaces do not matter. */
const emailLookup = (email) => lookup(String(email).trim().toLowerCase());

/** Stored form of a short code typed by a person (invitations, reset codes). */
const codeLookup = (code) => lookup(String(code).trim().toUpperCase());

/** Decrypts the named fields of a row in place and returns it. */
function openRow(row, fields) {
  if (!row) return row;
  for (const field of fields) if (field in row) row[field] = decrypt(row[field]);
  return row;
}

const openRows = (rows, fields) => rows.map((row) => openRow(row, fields));

/** Encrypted user columns: what to pass to openRow for a users row. */
const USER_FIELDS = ["nom", "prenom", "email"];

/** Column values for a user's identity, ready for INSERT/UPDATE. */
function sealUser({ nom, prenom, email }) {
  return { nom: encrypt(nom), prenom: encrypt(prenom), email: encrypt(email), email_lookup: emailLookup(email) };
}

module.exports = { encrypt, decrypt, lookup, emailLookup, codeLookup, openRow, openRows, USER_FIELDS, sealUser };
