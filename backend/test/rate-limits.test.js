const chai = require("chai");
const express = require("express");
const request = require("supertest");
const app = require("../server");
const { SEED_IDS } = require("./helpers/ids");
const { lookup } = require("../services/crypto");
const db = require("../db");
const { limiter, PgStore } = require("../services/rateLimit");

const { expect } = chai;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe("RATE LIMITS — shared Postgres store (#136)", () => {
  it("counts hits per key, resets after the window and on resetKey", async () => {
    const store = new PgStore("test-store");
    store.init({ windowMs: 200 });
    const key = `k-${Date.now()}`;
    expect((await store.increment(key)).totalHits).to.equal(1);
    expect((await store.increment(key)).totalHits).to.equal(2);
    await store.decrement(key);
    expect((await store.increment(key)).totalHits).to.equal(2);
    await sleep(250);
    expect((await store.increment(key)).totalHits).to.equal(1);
    await store.resetKey(key);
    const { rows } = await db.query("SELECT 1 FROM rate_limits WHERE key = $1", [lookup(`test-store:${key}`)]);
    expect(rows).to.have.length(0);
    // Keys carry IPs and identifiers: only their digest is stored.
    const { rows: plain } = await db.query("SELECT 1 FROM rate_limits WHERE key LIKE 'test-store:%'");
    expect(plain).to.have.length(0);
  });

  it("shares one budget between two instances of the same limiter", async () => {
    // Two apps stand in for two API instances behind the load balancer.
    const name = `shared-${Date.now()}`;
    const makeApp = () => {
      const a = express();
      a.get("/", limiter({ name, windowMs: 60000, max: 2, keyGenerator: () => "same-client" }), (req, res) => res.send("ok"));
      return a;
    };
    const [first, second] = [makeApp(), makeApp()];
    expect((await request(first).get("/")).status).to.equal(200);
    expect((await request(second).get("/")).status).to.equal(200);
    expect((await request(first).get("/")).status).to.equal(429);
    expect((await request(second).get("/")).status).to.equal(429);
  });

  it("locks out an account after 10 failed logins, whatever the client", async () => {
    const ref = "STD99136";
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app).post("/api/auth/login").send({ ref, password: `wrong-${i}` });
      expect(res.status, `attempt ${i}`).to.equal(401);
    }
    const blocked = await request(app).post("/api/auth/login").send({ ref, password: "anything" });
    expect(blocked.status).to.equal(429);
  });

  it("does not count successful logins against the account", async () => {
    for (let i = 0; i < 12; i += 1) {
      const res = await request(app).post("/api/auth/login").send({ ref: "PROF001", password: "password" });
      expect(res.status, `login ${i}`).to.equal(200);
    }
  });

  it("limits direct messages per account, apart from the global chat budget", async () => {
    const login = await request(app).post("/api/auth/login").send({ ref: "STD25001", password: "password" });
    const send = (body) => request(app).post("/api/messages").set("Authorization", `Bearer ${login.body.token}`).send(body);
    const direct = await send({ receiver_id: SEED_IDS.teacher, content: "salut" });
    expect(direct.status).to.equal(201);
    expect(direct.headers["ratelimit-limit"]).to.equal("60");
    const global = await send({ is_global: true, content: "salut tout le monde" });
    expect(global.headers["ratelimit-limit"]).to.equal("30");
  });

  it("counts chat reactions per account, not per address", async () => {
    // On Render every direct call arrives from the same internal addresses.
    const react = async (ref) => {
      const { body } = await request(app).post("/api/auth/login").send({ ref, password: "password" });
      return () =>
        request(app)
          .post("/api/messages/01940000-0000-7000-8000-00000000ffff/reactions")
          .set("Authorization", `Bearer ${body.token}`)
          .send({ emoji: "👍" });
    };
    const [student, teacher] = [await react("STD25001"), await react("PROF001")];
    const before = Number((await teacher()).headers["ratelimit-remaining"]);
    await student();
    await student();
    expect(Number((await teacher()).headers["ratelimit-remaining"])).to.equal(before - 1);
  });
});
