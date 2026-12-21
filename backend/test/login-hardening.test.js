const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");

const { expect } = chai;

// bcrypt hash of "password", same as db/seed.dev.js
const PASSWORD_HASH = "$2b$10$gjbcSWvJAI698s1zi3ZVxOrvjzbkaAqZIK8jEkDSf6ixszON.EWji";

const login = (ref, password) => request(app).post("/api/auth/login").send({ ref, password });

describe("LOGIN HARDENING (#182)", () => {
  const ref = "STD99182";

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = $1", [ref]);
    await insertUser(db, {
      ref, nom: "Lock", prenom: "Test", email: "hei.lock182@gmail.com",
      pseudo: "lock182", password: PASSWORD_HASH, role: "student",
    });
  });

  after(async () => {
    await db.query("DELETE FROM users WHERE ref = $1", [ref]);
  });

  it("locks the account itself: switching between ref, email and pseudo shares one budget", async () => {
    const identifiers = [ref, "hei.lock182@gmail.com", "lock182"];
    for (let i = 0; i < 10; i += 1) {
      const res = await login(identifiers[i % 3], `wrong-${i}`);
      expect(res.status, `attempt ${i}`).to.equal(401);
    }
    // Even the right password is refused while the account is locked.
    const locked = await login("lock182", "password");
    expect(locked.status).to.equal(429);
  });

  it("writes failed logins and the lock to the audit log", async () => {
    const { rows } = await db.query(
      `SELECT action, COUNT(*)::int AS n FROM admin_audit_log
       WHERE target_id = (SELECT id FROM users WHERE ref = $1)
       GROUP BY action`,
      [ref],
    );
    const counts = Object.fromEntries(rows.map((r) => [r.action, r.n]));
    expect(counts["auth.login.failed"]).to.equal(10);
    expect(counts["auth.login.locked"]).to.equal(1);
  });

  it("answers the code check the same way for an unknown email and a wrong code", async () => {
    const send = (email) =>
      request(app).post("/api/auth/forgot-password/verify-code").send({ email, code: "ABC123" });
    const [unknown, wrong] = await Promise.all([send("nobody182@example.com"), send("hei.lock182@gmail.com")]);
    expect(unknown.status).to.equal(wrong.status);
    expect(unknown.body).to.deep.equal(wrong.body);
  });

  it("answers the code request the same way whether the email exists or not", async () => {
    const send = (email) => request(app).post("/api/auth/forgot-password").send({ email });
    const [unknown, known] = await Promise.all([send("nobody182@example.com"), send("hei.lock182@gmail.com")]);
    expect(unknown.status).to.equal(200);
    expect(unknown.body).to.deep.equal(known.body);
  });
});
