const net = require("node:net");
const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");

const { expect } = chai;
const USERS = [["STD98201", "device-a@example.com"], ["STD98202", "device-b@example.com"]];
const REFS = USERS.map(([ref]) => ref);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe("LOGIN FROM A NEW DEVICE (#182)", function () {
  this.timeout(10000);
  const ids = {};
  const clean = () => db.query("DELETE FROM users WHERE ref = ANY($1)", [REFS]);

  beforeEach(async () => {
    await clean();
    for (const [ref, email] of USERS)
      ids[ref] = await insertUser(db, { ref, nom: "Device", prenom: "Test", email, pseudo: `device_${ref}`, role: "student" });
    await db.query("UPDATE users SET first_login = FALSE WHERE ref = ANY($1)", [REFS]);
  });
  after(clean);

  const login = (agent, ref, password = "password") => agent.post("/api/auth/login").send({ ref, password });
  const alerts = async (ref) => {
    await wait(100); // sent without delaying the login
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM push_notifications WHERE user_id = $1 AND type = 'security'", [ids[ref]]);
    return rows[0].n;
  };

  it("alerts once per browser, and again from another one", async () => {
    const laptop = request.agent(app);
    const res = await login(laptop, REFS[0]);
    expect(res.status).to.equal(200);
    const cookie = res.headers["set-cookie"].find((c) => c.startsWith("hei_device="));
    expect(cookie).to.match(/HttpOnly/).and.match(/SameSite=Strict/).and.match(/Path=\/api\/auth/);
    expect(cookie).not.to.include(ids[REFS[0]]);
    expect(await alerts(REFS[0])).to.equal(1);

    await login(laptop, REFS[0]);
    expect(await alerts(REFS[0])).to.equal(1);

    await login(request.agent(app), REFS[0]);
    expect(await alerts(REFS[0])).to.equal(2);
  });

  it("keeps accounts apart on a shared browser", async () => {
    const shared = request.agent(app);
    await login(shared, REFS[0]);
    await login(shared, REFS[1]);
    expect(await alerts(REFS[1])).to.equal(1);
    await login(shared, REFS[0]);
    expect(await alerts(REFS[0])).to.equal(1);
  });

  it("does not trust a made-up cookie", async () => {
    await request(app).post("/api/auth/login").set("Cookie", `hei_device=${"a".repeat(64)}`).send({ ref: REFS[0], password: "password" });
    expect(await alerts(REFS[0])).to.equal(1);
  });

  it("says nothing on a failed login or on the very first one", async () => {
    await login(request.agent(app), REFS[0], "wrong-password");
    expect(await alerts(REFS[0])).to.equal(0);
    await db.query("UPDATE users SET first_login = TRUE WHERE id = $1", [ids[REFS[0]]]);
    await login(request.agent(app), REFS[0]);
    expect(await alerts(REFS[0])).to.equal(0);
  });

  it("after a password change, only the other browsers are new again", async () => {
    const mine = request.agent(app);
    const other = request.agent(app);
    await login(other, REFS[0]);
    const { body } = await login(mine, REFS[0]);
    expect(await alerts(REFS[0])).to.equal(2);
    const changed = await mine.patch("/api/auth/password").set("Authorization", `Bearer ${body.token}`)
      .send({ current: "password", newPassword: "another-password-182" });
    expect(changed.status).to.equal(200);
    await login(mine, REFS[0], "another-password-182");
    expect(await alerts(REFS[0])).to.equal(2);
    await login(other, REFS[0], "another-password-182");
    expect(await alerts(REFS[0])).to.equal(3);
  });

  it("answers a reset request at once, whether the email is known or not", async () => {
    // A mail server that accepts the connection and never answers.
    const sockets = [];
    const server = net.createServer((socket) => sockets.push(socket.on("error", () => {})));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { SMTP_HOST, SMTP_PORT } = process.env;
    Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(server.address().port) });
    try {
      const send = (email) => request(app).post("/api/auth/forgot-password/send-email").send({ email }).timeout(1500);
      const [known, unknown] = [await send(USERS[0][1]), await send("nobody-182@example.com")];
      expect([known.status, known.body]).to.deep.equal([unknown.status, unknown.body]);
      await wait(200);
      expect(sockets, "the email was being sent").to.have.length(1);
    } finally {
      for (const [key, value] of Object.entries({ SMTP_HOST, SMTP_PORT }))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      sockets.forEach((socket) => socket.destroy());
      server.close();
    }
  });
});
