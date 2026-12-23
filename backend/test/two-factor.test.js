const chai = require("chai");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { io: ioc } = require("socket.io-client");

const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");
const { decrypt } = require("../services/crypto");
const twoFactor = require("../services/twoFactor");

const { expect } = chai;

const STUDENT = "STD99181";
const ADMIN = "ADMIN981";
const post = (route, body, token) => {
  const req = request(app).post(`/api/auth/${route}`);
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req.send(body);
};
const login = (ref) => post("login", { ref, password: "password" });
const get = (url, token) => request(app).get(url).set("Authorization", `Bearer ${token}`);
const codeNow = (secret, drift = 0) => twoFactor.totp(secret, twoFactor.currentStep() + drift);
const wrongCode = (secret) => {
  const valid = [-2, -1, 0, 1, 2].map((drift) => codeNow(secret, drift));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((code) => !valid.includes(code));
};

describe("TWO-FACTOR AUTHENTICATION (#181)", function () {
  this.timeout(20000);
  const ids = {};

  const enable = async (ref) => {
    const token = (await login(ref)).body.token;
    const setup = await post("2fa/setup", { password: "password" }, token);
    const res = await post("2fa/enable", { setup: setup.body.setup, code: codeNow(setup.body.secret) }, token);
    expect(res.status, JSON.stringify(res.body)).to.equal(200);
    // Forget the code just used, so that a test can sign in within the same 30 seconds.
    await db.query("UPDATE user_two_factor SET last_step = 0 WHERE user_id = $1", [ids[ref]]);
    return { secret: setup.body.secret, codes: res.body.recovery_codes, token: res.body.token, before: token, body: res.body };
  };
  const audit = async (ref) =>
    (await db.query("SELECT action FROM admin_audit_log WHERE target_id = $1", [ids[ref]])).rows.map((r) => r.action);

  beforeEach(async () => {
    await db.query("DELETE FROM users WHERE ref = ANY($1)", [[STUDENT, ADMIN]]);
    ids[STUDENT] = await insertUser(db, { ref: STUDENT, nom: "Two", prenom: "Factor", email: "two.factor@example.com", pseudo: "twofactor", role: "student" });
    ids[ADMIN] = await insertUser(db, { ref: ADMIN, nom: "Two", prenom: "Admin", email: "two.admin@example.com", pseudo: "twoadmin", role: "admin" });
  });
  after(() => db.query("DELETE FROM users WHERE ref = ANY($1)", [[STUDENT, ADMIN]]));

  it("computes the RFC 6238 test vectors", () => {
    const secret = twoFactor.toBase32(Buffer.from("12345678901234567890"));
    expect(secret).to.equal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    for (const [time, code] of [
      [59, "287082"], [1111111109, "081804"], [1111111111, "050471"],
      [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"],
    ])
      expect(twoFactor.totp(secret, Math.floor(time / 30)), String(time)).to.equal(code);
  });

  it("turns on, signs out the other devices and stores nothing readable", async () => {
    const { secret, codes, token, before, body } = await enable(STUDENT);
    expect(codes).to.have.length(10);
    expect(new Set(codes)).to.have.property("size", 10);
    expect(body.user.two_factor).to.equal(true);
    expect((await get("/api/auth/me", before)).status).to.equal(401);
    expect((await get("/api/auth/me", token)).body.two_factor).to.equal(true);

    const { rows } = await db.query("SELECT secret FROM user_two_factor WHERE user_id = $1", [ids[STUDENT]]);
    expect(rows[0].secret).to.not.include(secret);
    expect(decrypt(rows[0].secret)).to.equal(secret);
    const stored = (await db.query("SELECT code FROM recovery_codes WHERE user_id = $1", [ids[STUDENT]])).rows;
    expect(stored).to.have.length(10);
    expect(stored.map((r) => r.code).join()).to.not.include(codes[0].replace("-", ""));
    expect(await audit(STUDENT)).to.include("auth.2fa.enabled");
  });

  it("saves nothing until a right code confirms the key", async () => {
    const { token } = (await login(STUDENT)).body;
    expect((await post("2fa/setup", { password: "wrong" }, token)).status).to.equal(400);
    const { setup, secret, otpauth_url } = (await post("2fa/setup", { password: "password" }, token)).body;
    expect(otpauth_url).to.equal(`otpauth://totp/HEI%20STDhub%3A${STUDENT}?secret=${secret}&issuer=HEI%20STDhub`);
    expect((await post("2fa/enable", { setup, code: wrongCode(secret) }, token)).status).to.equal(400);
    expect((await login(STUDENT)).body).to.have.property("token");
  });

  it("refuses a setup started by someone else", async () => {
    const mine = (await login(STUDENT)).body.token;
    const other = (await login(ADMIN)).body.token;
    const { setup, secret } = (await post("2fa/setup", { password: "password" }, other)).body;
    const res = await post("2fa/enable", { setup, code: codeNow(secret) }, mine);
    expect(res.body.code).to.equal("SETUP_EXPIRED");
  });

  it("gives no session for the password alone, then one for the code", async () => {
    const { secret } = await enable(STUDENT);
    const first = await login(STUDENT);
    expect(first.status).to.equal(200);
    expect(first.body).to.have.keys(["two_factor_required", "challenge"]);
    expect(first.headers).to.not.have.property("set-cookie");
    expect((await get("/api/auth/me", first.body.challenge)).status, "challenge as access token").to.equal(401);

    const { challenge } = first.body;
    expect((await post("2fa/verify", { challenge, code: wrongCode(secret) })).status).to.equal(401);
    const done = await post("2fa/verify", { challenge, code: codeNow(secret) });
    expect(done.status).to.equal(200);
    expect(done.headers["set-cookie"].join()).to.include("hei_refresh=");
    expect(done.body.access.role).to.equal("student");
    expect(await audit(STUDENT)).to.include("auth.2fa.failed");
  });

  it("does not take an access token or an expired challenge as a challenge", async () => {
    const { secret, token } = await enable(STUDENT);
    const claims = jwt.decode((await login(STUDENT)).body.challenge);
    const expired = jwt.sign({ ...claims, iat: 1, exp: 2 }, process.env.JWT_SECRET);
    for (const challenge of [token, expired, "x"]) {
      const res = await post("2fa/verify", { challenge, code: codeNow(secret) });
      expect(res.status).to.equal(401);
      expect(res.body.code).to.equal("CHALLENGE_EXPIRED");
    }
  });

  it("voids a pending challenge when the password changes", async () => {
    const { secret, token } = await enable(STUDENT);
    const { challenge } = (await login(STUDENT)).body;
    const changed = await request(app).patch("/api/auth/password").set("Authorization", `Bearer ${token}`)
      .send({ current: "password", newPassword: "another-password" });
    expect(changed.body.user.two_factor).to.equal(true);
    expect((await post("2fa/verify", { challenge, code: codeNow(secret) })).body.code).to.equal("CHALLENGE_EXPIRED");
  });

  it("accepts one step of clock drift, not two", async () => {
    const secret = twoFactor.generateSecret();
    const now = twoFactor.currentStep();
    expect(twoFactor.matchingStep(secret, twoFactor.totp(secret, now - 1))).to.equal(now - 1);
    expect(twoFactor.matchingStep(secret, twoFactor.totp(secret, now + 1))).to.equal(now + 1);
    expect(twoFactor.matchingStep(secret, twoFactor.totp(secret, now - 3))).to.equal(null);
  });

  it("uses each code once, even for parallel requests", async () => {
    const { secret, codes } = await enable(STUDENT);
    const { challenge } = (await login(STUDENT)).body;
    for (const code of [codeNow(secret), codes[0]]) {
      const results = await Promise.all([1, 2, 3].map(() => post("2fa/verify", { challenge, code })));
      expect(results.map((r) => r.status).sort(), code).to.deep.equal([200, 401, 401]);
    }
    expect(await audit(STUDENT)).to.include("auth.2fa.recovery_used");
  });

  it("locks the account after 5 wrong codes, right code included", async () => {
    const { secret } = await enable(STUDENT);
    const { challenge } = (await login(STUDENT)).body;
    for (let i = 0; i < 5; i++)
      expect((await post("2fa/verify", { challenge, code: wrongCode(secret) })).status).to.equal(401);
    expect((await post("2fa/verify", { challenge, code: codeNow(secret) })).status).to.equal(429);
    expect(await audit(STUDENT)).to.include("auth.2fa.locked");
  });

  it("replaces recovery codes against a valid code", async () => {
    const { secret, codes, token } = await enable(STUDENT);
    expect((await post("2fa/recovery-codes", { code: wrongCode(secret) }, token)).status).to.equal(400);
    const res = await post("2fa/recovery-codes", { code: codeNow(secret) }, token);
    expect(res.body.recovery_codes).to.have.length(10);
    const { challenge } = (await login(STUDENT)).body;
    expect((await post("2fa/verify", { challenge, code: codes[0] })).status).to.equal(401);
    // Typed in lower case and without the dash.
    const typed = res.body.recovery_codes[0].toLowerCase().replace("-", "");
    expect((await post("2fa/verify", { challenge, code: typed })).status).to.equal(200);
  });

  it("moves to a new phone with a recovery code; the old app then stops working", async () => {
    const { secret, codes, token } = await enable(ADMIN);
    expect((await post("2fa/setup", { password: "password" }, token)).status, "no code").to.equal(400);
    const next = (await post("2fa/setup", { password: "password", code: codes[0] }, token)).body;
    expect((await get("/api/admin/users", token)).status, "still on meanwhile").to.equal(200);
    const moved = await post("2fa/enable", { setup: next.setup, code: codeNow(next.secret) }, token);
    expect(moved.status).to.equal(200);
    const { challenge } = (await login(ADMIN)).body;
    expect((await post("2fa/verify", { challenge, code: codeNow(secret) })).status).to.equal(401);
    expect((await post("2fa/verify", { challenge, code: codeNow(next.secret, 1) })).status).to.equal(200);
  });

  it("lets a student turn it off, never an admin", async () => {
    const student = await enable(STUDENT);
    expect((await post("2fa/disable", { code: wrongCode(student.secret) }, student.token)).status).to.equal(400);
    const off = await post("2fa/disable", { code: codeNow(student.secret) }, student.token);
    expect(off.body.user.two_factor).to.equal(false);
    expect((await login(STUDENT)).body).to.have.property("token");

    const admin = await enable(ADMIN);
    expect((await post("2fa/disable", { code: codeNow(admin.secret) }, admin.token)).status).to.equal(403);
  });

  it("keeps an admin at student level until it is on", async () => {
    const { token, user } = (await login(ADMIN)).body;
    expect(user.two_factor).to.equal(false);
    const refused = await get("/api/admin/users", token);
    expect(refused.status).to.equal(403);
    expect(refused.body.code).to.equal("TWO_FACTOR_REQUIRED");
    expect((await get("/api/posts", token)).status).to.equal(200);
    // POST /register creates accounts for admins without an invitation.
    const created = await post("register", { ref: "STD99182", nom: "A", prenom: "B", email: "a.b@example.com", pseudo: "ab181", password: "password", role: "student" }, token);
    expect(created.status).to.be.within(400, 403);
    expect((await get("/api/admin/users", (await enable(ADMIN)).token)).status).to.equal(200);
  });

  it("keeps the admin socket room closed until it is on", async () => {
    const { io } = { io: app.get("io") };
    await new Promise((resolve) => io.httpServer.listen(0, resolve));
    const { port } = io.httpServer.address();
    const isInAdminRoom = async (token) => {
      const socket = ioc(`http://localhost:${port}`, { transports: ["websocket"], auth: { token }, reconnection: false });
      await new Promise((resolve, reject) => socket.on("connect", resolve).on("connect_error", reject));
      socket.emit("user:join");
      await new Promise((resolve) => setTimeout(resolve, 300));
      const inside = io.sockets.adapter.rooms.get("user-admins")?.has(socket.id) ?? false;
      socket.close();
      return inside;
    };
    try {
      expect(await isInAdminRoom((await login(ADMIN)).body.token)).to.equal(false);
      expect(await isInAdminRoom((await enable(ADMIN)).token)).to.equal(true);
    } finally {
      await new Promise((resolve) => io.httpServer.close(resolve));
    }
  });

  it("reset-2fa removes it and closes the sessions", async () => {
    const { token } = await enable(ADMIN);
    const run = (ref) => promisify(execFile)(process.execPath, [path.join(__dirname, "../scripts/reset-2fa.js"), "--ref", ref]);
    expect((await run(ADMIN.toLowerCase())).stdout).to.include(`${ADMIN} removed`);
    expect((await get("/api/auth/me", token)).status).to.equal(401);
    expect((await login(ADMIN)).body).to.have.property("token");
    expect(await audit(ADMIN)).to.include("auth.2fa.reset");
    const again = await run(ADMIN).catch((err) => err);
    expect(again.code).to.equal(1);
    expect(again.stderr).to.include("has no second factor");
  });
});
