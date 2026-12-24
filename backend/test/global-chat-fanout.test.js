const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");
const { purgeOldNotifications } = require("../services/messagePurgeJob");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

// bcrypt hash of "password", same as db/seed.dev.js
const PASSWORD_HASH = "$2b$10$gjbcSWvJAI698s1zi3ZVxOrvjzbkaAqZIK8jEkDSf6ixszON.EWji";

const login = async (ref) => {
  const res = await loginAs(ref);
  return res.body.token || "";
};

const notificationCount = async () =>
  (await db.query("SELECT COUNT(*)::int AS n FROM push_notifications")).rows[0].n;

// Notifications are saved fire-and-forget after the response.
const settle = () => new Promise((r) => setTimeout(r, 300));

describe("GLOBAL CHAT — no notification fan-out (#188)", () => {
  const floodRef = "STD99188";
  let token;
  let floodToken;

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = $1", [floodRef]);
    await insertUser(db, {
      ref: floodRef, nom: "Flood", prenom: "Test", email: "hei.flood188@gmail.com",
      pseudo: "flood188", password: PASSWORD_HASH, role: "student",
    });
    [token, floodToken] = await Promise.all([login("PROF001"), login(floodRef)]);
    await settle(); // each login saves a "new device" notification (#315)
  });

  after(async () => {
    await db.query("DELETE FROM users WHERE ref = $1", [floodRef]);
  });

  const sendGlobal = (t, content) =>
    request(app)
      .post("/api/messages")
      .set("Authorization", `Bearer ${t}`)
      .send({ content, is_global: true });

  it("creates no notification row for a plain global message", async () => {
    const before = await notificationCount();
    const res = await sendGlobal(token, "message global sans mention #188");
    expect(res.status).to.equal(201);
    await settle();
    expect(await notificationCount()).to.equal(before);
  });

  it("notifies only the mentioned member", async () => {
    const before = await notificationCount();
    const res = await sendGlobal(token, "salut @2spicy4uwu et @inconnu188 #188");
    expect(res.status).to.equal(201);
    await settle();
    expect(await notificationCount()).to.equal(before + 1);
    const { rows } = await db.query(
      `SELECT u.pseudo FROM push_notifications n JOIN users u ON u.id = n.user_id
       WHERE n.type = 'mention' ORDER BY n.id DESC LIMIT 1`,
    );
    expect(rows[0].pseudo).to.equal("2spicy4uwu");
  });

  it("rate-limits global messages per user", async () => {
    let last;
    for (let i = 0; i < 31; i += 1) {
      last = await sendGlobal(floodToken, `flood ${i} #188`);
      if (i < 30) expect(last.status, `message ${i}`).to.equal(201);
    }
    expect(last.status).to.equal(429);

    // Another user is not affected by this account's limit.
    const other = await sendGlobal(token, "toujours possible #188");
    expect(other.status).to.equal(201);
  });

  it("purges notifications older than 90 days", async () => {
    const uid = (await db.query("SELECT id FROM users WHERE ref = 'PROF001'")).rows[0].id;
    await db.query("DELETE FROM push_notifications WHERE title LIKE '%#188'");
    await db.query(
      `INSERT INTO push_notifications (user_id, type, title, created_at)
       VALUES ($1, 'test', 'old #188', NOW() - INTERVAL '91 days'),
              ($1, 'test', 'recent #188', NOW() - INTERVAL '1 day')`,
      [uid],
    );
    await purgeOldNotifications();
    const { rows } = await db.query(
      "SELECT title FROM push_notifications WHERE title LIKE '%#188'",
    );
    expect(rows.map((r) => r.title)).to.deep.equal(["recent #188"]);
  });
});
