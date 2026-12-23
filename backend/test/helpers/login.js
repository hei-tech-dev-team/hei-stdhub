const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../server");
const db = require("../../db");
const { encrypt } = require("../../services/crypto");
const { generateSecret, totp, currentStep } = require("../../services/twoFactor");

const testKey = generateSecret();

// last_step 0: the same 30-second code can serve several test logins.
const enroll = (userId) =>
  db.query(
    `INSERT INTO user_two_factor (user_id, secret, last_step) VALUES ($1, $2, 0)
     ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = 0`,
    [userId, encrypt(testKey)],
  );

/**
 * Signs in like a member would and returns the final response. Admins and
 * developers need a second factor to use their role (#181): it is set up here.
 */
async function loginAs(ref, password = "password") {
  const res = await request(app).post("/api/auth/login").send({ ref, password });
  if (["admin", "developer"].includes(res.body.user?.role)) {
    await enroll(res.body.user.id);
    await db.query("UPDATE sessions SET two_factor_at = NOW() WHERE id = $1", [jwt.decode(res.body.token).sid]);
  }
  if (!res.body.two_factor_required) return res;
  await enroll(jwt.decode(res.body.challenge).sub);
  return request(app)
    .post("/api/auth/2fa/verify")
    .send({ challenge: res.body.challenge, code: totp(testKey, currentStep()) });
}

module.exports = { loginAs };
