const { expect } = require("chai");
const request = require("supertest");
const { io: ioc } = require("socket.io-client");
const app = require("../server");
const db = require("../db");
const { setNotice } = require("../services/siteNotices");
const { invalidateUserCache } = require("../services/sessionService");
const { SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

describe("SITE NOTICES — announcement and maintenance (#185)", function () {
  this.timeout(10000);
  const tokens = {};
  const send = (who, method, url, body) =>
    request(app)[method](url).set("Authorization", `Bearer ${tokens[who]}`).send(body);
  const notices = async () => (await request(app).get("/api/site")).body;

  before(async () => {
    for (const [who, ref] of [["dev", "DEV001"], ["admin", "ADMIN001"], ["student", "STD25001"]])
      tokens[who] = (await loginAs(ref)).body.token;
  });
  afterEach(async () => {
    await setNotice("announcement", null);
    await setNotice("maintenance", null);
  });

  it("is managed by developers only, with a recent code and a valid request", async () => {
    const body = { message: "Bonjour" };
    expect((await request(app).put("/api/dev/site/announcement").send(body)).status).to.equal(401);
    expect((await send("admin", "put", "/api/dev/site/announcement", body)).status).to.equal(403);
    expect((await send("admin", "delete", "/api/dev/site/maintenance")).status).to.equal(403);
    expect((await send("dev", "put", "/api/dev/site/other", body)).status).to.equal(400);
    expect((await send("dev", "put", "/api/dev/site/announcement", { message: "  " })).status).to.equal(400);
    expect((await send("dev", "put", "/api/dev/site/announcement", { message: "a".repeat(301) })).status).to.equal(400);

    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE user_id = (SELECT id FROM users WHERE ref = 'DEV001')");
    invalidateUserCache(SEED_IDS.developer);
    expect((await send("dev", "put", "/api/dev/site/announcement", body)).body.code).to.equal("STEP_UP_REQUIRED");
    tokens.dev = (await loginAs("DEV001")).body.token;
  });

  it("shows an announcement to everyone, replaces it, removes it and records it", async () => {
    expect(await notices()).to.deep.equal({ announcement: null, maintenance: null });
    await send("dev", "put", "/api/dev/site/announcement", { message: "Un" });
    expect((await send("dev", "put", "/api/dev/site/announcement", { message: "Deux" })).status).to.equal(200);
    expect(await notices()).to.deep.equal({ announcement: "Deux", maintenance: null });
    expect((await send("student", "get", "/api/posts")).status).to.equal(200);
    await send("dev", "delete", "/api/dev/site/announcement");
    expect((await notices()).announcement).to.equal(null);
    const { rows } = await db.query("SELECT action FROM admin_audit_log WHERE action LIKE 'site.notice.%' ORDER BY id DESC LIMIT 3");
    expect(rows.map((r) => r.action)).to.deep.equal(["site.notice.clear", "site.notice.set", "site.notice.set"]);
  });

  it("closes the site to everyone but developers, then opens it again", async () => {
    await send("dev", "put", "/api/dev/site/maintenance", { message: "Retour à 18 h" });
    for (const who of ["student", "admin"]) {
      const res = await send(who, "get", "/api/posts");
      expect(res.status).to.equal(503);
      expect(res.body).to.deep.equal({ error: "Retour à 18 h", code: "MAINTENANCE" });
      expect((await send(who, "get", "/api/auth/me")).status).to.equal(200);
    }
    expect((await request(app).post("/api/auth/register").send({})).status).to.equal(503);
    expect((await send("dev", "get", "/api/posts")).status).to.equal(200);
    expect((await loginAs("DEV001")).status).to.equal(200);

    expect((await send("dev", "delete", "/api/dev/site/maintenance")).status).to.equal(200);
    expect((await send("student", "get", "/api/posts")).status).to.equal(200);
  });

  it("tells open pages, then drops members' live connections and refuses new ones", async () => {
    const io = app.get("io");
    const server = io.httpServer;
    const opened = !server.listening;
    if (opened) await new Promise((resolve) => server.listen(0, resolve));
    const clients = [];
    const connect = (who) => {
      const socket = ioc(`http://localhost:${server.address().port}`, { transports: ["websocket"], auth: { token: tokens[who] }, reconnection: false });
      clients.push(socket);
      return new Promise((resolve, reject) => socket.on("connect", () => resolve(socket)).on("connect_error", reject));
    };
    try {
      const [student, dev] = [await connect("student"), await connect("dev")];
      const told = new Promise((resolve) => student.on("site:notices", resolve));
      const dropped = new Promise((resolve) => student.on("disconnect", resolve));
      await send("dev", "put", "/api/dev/site/maintenance", { message: "Pause" });
      expect((await told).maintenance).to.equal("Pause");
      await dropped;
      expect(dev.connected).to.equal(true);
      const refused = await connect("student").catch((err) => err);
      expect(refused.message).to.equal("Maintenance en cours.");
    } finally {
      clients.forEach((c) => c.disconnect());
      if (opened) await new Promise((resolve) => server.close(resolve));
    }
  });
});
