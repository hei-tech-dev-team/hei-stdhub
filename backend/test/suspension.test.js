const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

const { expect } = chai;
const REFS = ["STD98301", "ADMIN983"];

describe("SUSPENDED ACCOUNTS (#183)", function () {
  this.timeout(10000);
  let admin;
  let developer;
  let memberId;
  let otherAdminId;
  const clean = () => db.query("DELETE FROM users WHERE ref = ANY($1)", [REFS]);
  const create = (ref, role) =>
    insertUser(db, { ref, nom: "Suspend", prenom: "Test", email: `${ref.toLowerCase()}@example.com`, pseudo: `susp_${ref}`, role });
  const suspend = (id, suspended, token = admin) =>
    request(app).patch(`/api/admin/users/${id}/suspension`).set("Authorization", `Bearer ${token}`).send({ suspended });
  const login = (ref, password = "password") => request(app).post("/api/auth/login").send({ ref, password });
  const me = (token) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);

  before(async () => {
    [admin, developer] = [(await loginAs("ADMIN001")).body.token, (await loginAs("DEV001")).body.token];
  });
  beforeEach(async () => {
    await clean();
    memberId = await create("STD98301", "student");
    otherAdminId = await create("ADMIN983", "admin");
  });
  after(clean);

  it("ends sessions and push, refuses the login like a wrong password, and can be undone", async () => {
    const { body } = await login("STD98301");
    await db.query("INSERT INTO push_subscriptions (user_id, endpoint, endpoint_lookup, auth_key, p256dh_key) VALUES ($1, 'e', $2, 'a', 'p')", [memberId, "9".repeat(64)]);
    const res = await suspend(memberId, true);
    expect(res.status).to.equal(200);
    expect(res.body.suspended_at).to.be.a("string");
    expect((await me(body.token)).status).to.equal(401);
    expect((await db.query("SELECT 1 FROM push_subscriptions WHERE user_id = $1", [memberId])).rowCount).to.equal(0);

    const [right, wrong] = [await login("STD98301"), await login("STD98301", "wrong-password")];
    expect(right.status).to.equal(401);
    expect(right.body).to.deep.equal(wrong.body);

    const list = await request(app).get("/api/admin/users?q=STD98301").set("Authorization", `Bearer ${admin}`);
    expect(list.body.users[0].suspended_at).to.equal(res.body.suspended_at);

    expect((await suspend(memberId, false)).body.suspended_at).to.equal(null);
    expect((await login("STD98301")).status).to.equal(200);
    const { rows } = await db.query("SELECT action FROM admin_audit_log WHERE target_id = $1 AND action LIKE 'user.%suspend' ORDER BY id", [memberId]);
    expect(rows.map((r) => r.action)).to.deep.equal(["user.suspend", "user.unsuspend"]);
  });

  it("stops a login that is waiting for its 2FA code", async () => {
    await loginAs("ADMIN983");
    const pending = await login("ADMIN983");
    expect(pending.body.two_factor_required).to.equal(true);
    expect((await suspend(otherAdminId, true, developer)).status).to.equal(200);
    const res = await request(app).post("/api/auth/2fa/verify").send({ challenge: pending.body.challenge, code: "123456" });
    expect(res.body.code).to.equal("CHALLENGE_EXPIRED");
  });

  it("is refused on oneself, on an admin by an admin, and to a student", async () => {
    expect((await suspend(SEED_IDS.admin, true)).status).to.equal(403);
    expect((await suspend(otherAdminId, true)).status).to.equal(403);
    const student = (await login("STD98301")).body.token;
    expect((await suspend(otherAdminId, true, student)).status).to.equal(403);
    const { rowCount } = await db.query("SELECT 1 FROM users WHERE suspended_at IS NOT NULL");
    expect(rowCount).to.equal(0);
  });
});
