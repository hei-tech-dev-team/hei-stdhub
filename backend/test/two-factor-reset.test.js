const chai = require("chai");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

describe("2FA RESET BY A DEVELOPER (#181)", function () {
  this.timeout(10000);
  let targetId;
  let targetToken;
  const clean = () => db.query("DELETE FROM users WHERE ref = 'ADMIN984'");
  const reset = (id, token) => request(app).delete(`/api/admin/users/${id}/two-factor`).set("Authorization", `Bearer ${token}`);
  const enrolled = async (id) => (await db.query("SELECT 1 FROM user_two_factor WHERE user_id = $1", [id])).rowCount === 1;

  beforeEach(async () => {
    await clean();
    targetId = await insertUser(db, { ref: "ADMIN984", nom: "Lost", prenom: "Phone", email: "lost.phone@example.com", pseudo: "lost_phone", role: "admin" });
    targetToken = (await loginAs("ADMIN984")).body.token;
  });
  after(clean);

  it("removes it, closes the sessions, tells the member and is audited", async () => {
    const developer = (await loginAs("DEV001")).body.token;
    const list = await request(app).get("/api/admin/users?q=ADMIN984").set("Authorization", `Bearer ${developer}`);
    expect(list.body.users[0].two_factor).to.equal(true);

    expect((await reset(targetId, developer)).status).to.equal(200);
    expect(await enrolled(targetId)).to.equal(false);
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${targetToken}`)).status).to.equal(401);
    const login = await request(app).post("/api/auth/login").send({ ref: "ADMIN984", password: "password" });
    expect(login.body.user.two_factor).to.equal(false);

    const audit = await db.query("SELECT actor_id FROM admin_audit_log WHERE action = 'auth.2fa.reset' AND target_id = $1", [targetId]);
    expect(audit.rows).to.deep.equal([{ actor_id: SEED_IDS.developer }]);
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM push_notifications WHERE user_id = $1 AND type = 'security'", [targetId]);
    expect(rows[0].n).to.be.at.least(2);

    expect((await reset(targetId, developer)).status).to.equal(400);
  });

  it("is refused to an admin, on oneself, and without a fresh code", async () => {
    const admin = (await loginAs("ADMIN001")).body.token;
    const developer = (await loginAs("DEV001")).body.token;
    expect((await reset(targetId, admin)).status).to.equal(403);
    expect((await reset(SEED_IDS.developer, developer)).status).to.equal(403);
    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE id = $1", [jwt.decode(developer).sid]);
    expect((await reset(targetId, developer)).body.code).to.equal("STEP_UP_REQUIRED");
    expect(await enrolled(targetId)).to.equal(true);
    expect(await enrolled(SEED_IDS.developer)).to.equal(true);
  });
});
