const crypto = require("crypto");
const db = require("../db");
const { encrypt, decrypt, codeLookup } = require("./crypto");

// Time-based one-time codes (RFC 6238) with the values every authenticator app
// supports: SHA-1, 6 digits, 30 seconds.
const STEP_SECONDS = 30;
const RECOVERY_CODE_COUNT = 10;
const ISSUER = "HEI STDhub";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const toBase32 = (buffer) => {
  const bits = [...buffer].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{1,5}/g).map((chunk) => BASE32[parseInt(chunk.padEnd(5, "0"), 2)]).join("");
};

const fromBase32 = (value) => {
  const bits = [...value].map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
};

const generateSecret = () => toBase32(crypto.randomBytes(20));

const currentStep = () => Math.floor(Date.now() / 1000 / STEP_SECONDS);

function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, "0");
}

/** Step whose code is `code`, one step of clock drift allowed either way; null if none. */
function matchingStep(secret, code) {
  const now = currentStep();
  return [now, now - 1, now + 1].find((step) => totp(secret, step) === code) ?? null;
}

const otpauthUrl = (secret, ref) =>
  `otpauth://totp/${encodeURIComponent(`${ISSUER}:${ref}`)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}`;

/** SQL column telling whether the user row named `alias` has a second factor. */
const twoFactorColumn = (alias) =>
  `EXISTS (SELECT 1 FROM user_two_factor t WHERE t.user_id = ${alias}.id) AS two_factor`;

/**
 * Checks and uses up a code: "app", "recovery" or null. Each code works once, even when two
 * requests send it together: the UPDATE decides, not the read before it.
 */
async function consumeCode(userId, input) {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{6}$/.test(code)) {
    const { rows } = await db.query("SELECT secret FROM user_two_factor WHERE user_id = $1", [userId]);
    const step = rows[0] ? matchingStep(decrypt(rows[0].secret), code) : null;
    if (step === null) return null;
    const { rowCount } = await db.query(
      "UPDATE user_two_factor SET last_step = $2 WHERE user_id = $1 AND last_step < $2",
      [userId, step],
    );
    return rowCount ? "app" : null;
  }
  const { rowCount } = await db.query(
    "UPDATE recovery_codes SET used_at = NOW() WHERE user_id = $1 AND code = $2 AND used_at IS NULL",
    [userId, codeLookup(code)],
  );
  return rowCount ? "recovery" : null;
}

/** Replaces every recovery code; the plain codes are only ever returned here. */
async function replaceRecoveryCodes(client, userId) {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => toBase32(crypto.randomBytes(10)).slice(0, 10));
  await client.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
  await client.query("INSERT INTO recovery_codes (user_id, code) SELECT $1, unnest($2::text[])", [
    userId,
    codes.map(codeLookup),
  ]);
  return codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);
}

/** Turns the second factor on, or moves it to a new app. `step` is the code just confirmed. */
async function enable(client, userId, secret, step) {
  await client.query(
    `INSERT INTO user_two_factor (user_id, secret, last_step) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE
       SET secret = EXCLUDED.secret, last_step = EXCLUDED.last_step, enabled_at = NOW()`,
    [userId, encrypt(secret), step],
  );
  return replaceRecoveryCodes(client, userId);
}

async function disable(client, userId) {
  await client.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
  const { rowCount } = await client.query("DELETE FROM user_two_factor WHERE user_id = $1", [userId]);
  return rowCount === 1;
}

module.exports = {
  generateSecret, currentStep, totp, matchingStep, otpauthUrl, twoFactorColumn,
  consumeCode, replaceRecoveryCodes, enable, disable, toBase32,
};
