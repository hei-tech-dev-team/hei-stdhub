const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

const { expect } = chai;
const REF = "STD98185";

describe("SESSIONS OF A MEMBER (#185)", function () {
  this.timeout(10000);
  let id;
  let dev;
  const call = (method, path, token) => request(app)[method](`/api/dev/users${path}`).set("Authorization", `Bearer ${token}`);
  const login = async () => (await request(app).post("/api/auth/login").set("User-Agent", "Firefox test").send({ ref: REF, password: "password" })).body.token;
  const me = async (token) => (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`)).status;

  before(async () => {
    id = await insertUser(db, { ref: REF, nom: "Session", prenom: "Test", email: "session185@example.com", pseudo: "session_185", role: "student" });
    dev = (await loginAs("DEV001")).body.token;
  });
  after(() => db.query("DELETE FROM users WHERE id = $1", [id]));

  it("is for developers only", async () => {
    const admin = (await loginAs("ADMIN001")).body.token;
    for (const [method, path] of [["get", `/${id}`], ["delete", `/${id}/sessions`], ["delete", `/${id}/sessions/${id}`]]) {
      expect((await request(app)[method](`/api/dev/users${path}`)).status).to.equal(401);
      expect((await call(method, path, admin)).status).to.equal(403);
    }
  });

  it("shows the sessions, then closes one or all of them, and records it", async () => {
    const [first, second, third] = [await login(), await login(), await login()];
    const { body } = await call("get", `/${id}`, dev);
    expect(body.user).to.include({ ref: REF, nom: "Session", two_factor: false });
    expect(body.user).to.not.have.property("password");
    expect(body.sessions).to.have.length(3);
    expect(body.sessions[0]).to.include({ user_agent: "Firefox test", current: false });
    expect(JSON.stringify(body)).to.not.match(/refresh_token|csrf/);

    // Most recent first.
    expect((await call("delete", `/${id}/sessions/${body.sessions[0].id}`, dev)).status).to.equal(200);
    expect(await Promise.all([first, second, third].map(me))).to.deep.equal([200, 200, 401]);
    expect((await call("delete", `/${id}/sessions/${body.sessions[0].id}`, dev)).status).to.equal(404);
    // A session of someone else cannot be closed through this member.
    expect((await call("delete", `/${SEED_IDS.teacher}/sessions/${body.sessions[1].id}`, dev)).status).to.equal(404);

    expect((await call("delete", `/${id}/sessions`, dev)).status).to.equal(200);
    expect(await Promise.all([first, second].map(me))).to.deep.equal([401, 401]);
    expect(await me(await login())).to.equal(200);

    const { rows } = await db.query("SELECT action FROM admin_audit_log WHERE target_id = $1 AND action LIKE 'user.sessions.%' ORDER BY id", [id]);
    expect(rows.map((r) => r.action)).to.deep.equal(["user.sessions.view", "user.sessions.revoke", "user.sessions.revoke"]);
  });

  it("needs a fresh code to close sessions, and a valid member", async () => {
    expect((await call("get", "/abc", dev)).status).to.equal(400);
    expect((await call("get", "/01940000-0000-7000-8000-00000000ffff", dev)).status).to.equal(404);
    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE user_id = $1", [SEED_IDS.developer]);
    require("../services/sessionService").invalidateUserCache(SEED_IDS.developer);
    expect((await call("delete", `/${id}/sessions`, dev)).body.code).to.equal("STEP_UP_REQUIRED");
    expect((await call("get", `/${id}`, dev)).status).to.equal(200);
  });
});
