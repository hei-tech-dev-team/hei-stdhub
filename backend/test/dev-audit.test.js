const chai = require("chai");
const express = require("express");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { logAdminAction } = require("../services/auditLog");
const { limiter } = require("../services/rateLimit");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

describe("AUDIT LOG VIEWER (#185)", function () {
  this.timeout(10000);
  const tokens = {};
  const mark = `test185.${Date.now()}`;
  const get = (who, path) => request(app).get(`/api/dev/audit${path}`).set("Authorization", `Bearer ${tokens[who]}`);
  const admin = { user: { id: SEED_IDS.admin, role: "admin" }, clientIp: "203.0.113.9" };

  before(async () => {
    for (const [who, ref] of [["admin", "ADMIN001"], ["dev", "DEV001"], ["teacher", "PROF001"]]) tokens[who] = (await loginAs(ref)).body.token;
    await logAdminAction(admin, `${mark}.one`, SEED_IDS.teacher, { ref: "PROF001" });
    await logAdminAction({}, `${mark}.two`, null, { identifier: '=HYPERLINK("x")' });
    await logAdminAction(admin, `${mark}.three`, null);
  });

  it("is for developers only", async () => {
    for (const path of ["", "/export", "/security"]) {
      expect((await request(app).get(`/api/dev/audit${path}`)).status).to.equal(401);
      for (const who of ["admin", "teacher"]) expect((await get(who, path)).status, who).to.equal(403);
    }
  });

  it("lists the newest first, readable, page by page", async () => {
    const first = (await get("dev", `?action=${mark}&limit=2`)).body;
    expect(first.entries.map((e) => e.action)).to.deep.equal([`${mark}.three`, `${mark}.two`]);
    expect(first.has_more).to.equal(true);
    const next = (await get("dev", `?action=${mark}&limit=2&before=${first.entries[1].id}`)).body;
    expect(next.has_more).to.equal(false);
    expect(next.entries).to.have.length(1);
    expect(next.entries[0]).to.include({ action: `${mark}.one`, actor_ref: "ADMIN001", target_ref: "PROF001", ip: "203.0.113.9" });
    expect(next.entries[0].details).to.deep.equal({ ref: "PROF001" });
  });

  it("filters by actor, target and date", async () => {
    const actions = async (query) => (await get("dev", `?action=${mark}&${query}`)).body.entries.map((e) => e.action.split(".").pop());
    expect(await actions("actor=admin001")).to.deep.equal(["three", "one"]);
    expect(await actions(`target=${SEED_IDS.teacher}`)).to.deep.equal(["one"]);
    expect(await actions("actor=NOBODY")).to.deep.equal([]);
    const now = new Date().toISOString();
    expect(await actions(`from=${now}`)).to.deep.equal([]);
    expect(await actions(`to=${now}`)).to.have.length(3);
    expect((await get("dev", "?from=yesterday")).status).to.equal(400);
    expect((await get("dev", "?before=abc")).status).to.equal(400);
  });

  it("sums up failed logins, new devices and rate limits", async () => {
    const before = (await get("dev", "/security?days=1")).body;
    const ip = "198.51.100.185";
    for (const target of [SEED_IDS.student, SEED_IDS.student, null]) await logAdminAction({ clientIp: ip }, "auth.login.failed", target);
    // The very first login of an account is not a new device.
    await db.query("UPDATE users SET first_login = FALSE WHERE id = $1", [SEED_IDS.student]);
    await request(app).post("/api/auth/login").send({ ref: "STD25001", password: "password" });

    const small = express();
    small.use(limiter({ name: `t185-${Date.now()}`, windowMs: 60000, max: 1 }), (req, res) => res.sendStatus(200));
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await request(small).get("/")).status);
    expect(statuses).to.deep.equal([200, 429, 429, 429]);

    const { counts, accounts, ips } = (await get("dev", "/security?days=1")).body;
    const added = (action) => counts[action] - before.counts[action];
    expect(added("auth.login.failed")).to.equal(3);
    expect(added("auth.login.new_device")).to.equal(1);
    expect(added("rate_limit.hit"), "one line per window").to.equal(1);
    expect(accounts.find((a) => a.ref === "STD25001").count).to.be.at.least(2);
    expect(ips.find((row) => row.ip === ip)).to.include({ count: 3, accounts: 1 });
  });

  it("exports a safe CSV with a fresh code only, and records it", async () => {
    const res = await get("dev", `/export?action=${mark}`);
    expect(res.status).to.equal(200);
    expect(res.headers["content-type"]).to.include("text/csv");
    expect(res.text.trim().split("\r\n")).to.have.length(4);
    expect(res.text).to.include("203.0.113.9");
    const own = (await get("dev", "?action=audit.export&limit=1")).body.entries[0];
    expect(own).to.include({ actor_ref: "DEV001" });
    expect(own.details).to.include({ action: mark, rows: 3 });

    await logAdminAction({ user: { id: SEED_IDS.admin, role: "=1+1" } }, `${mark}.formula`);
    expect((await get("dev", `/export?action=${mark}.formula`)).text).to.include(`"'=1+1"`);

    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE user_id = $1", [SEED_IDS.developer]);
    require("../services/sessionService").invalidateUserCache(SEED_IDS.developer);
    expect((await get("dev", "/export")).body.code).to.equal("STEP_UP_REQUIRED");
    expect((await get("dev", "")).status).to.equal(200);
  });
});
