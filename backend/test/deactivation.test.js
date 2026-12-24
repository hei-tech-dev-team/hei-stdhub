const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { encrypt } = require("../services/crypto");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

describe("SELF-DEACTIVATION (#183)", function () {
  this.timeout(10000);
  let id;
  let token;
  let other;
  const as = (t) => ({ Authorization: `Bearer ${t}` });
  const login = () => request(app).post("/api/auth/login").send({ ref: "STD98303", password: "password" });
  const deactivate = (password) => request(app).post("/api/account/deactivation").set(as(token)).send({ password });
  /** What another member finds: [search, contacts, contacts total matches, profile status]. */
  const visible = async () => {
    const [search, contacts, profile] = await Promise.all([
      request(app).get("/api/messages/search?q=STD98303").set(as(other)),
      request(app).get("/api/messages/contacts?q=STD98303").set(as(other)),
      request(app).get("/api/auth/user/STD98303").set(as(other)),
    ]);
    return [search.body.length, contacts.body.users.length, contacts.body.total, profile.status];
  };

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = 'STD98303'");
    id = await insertUser(db, { ref: "STD98303", nom: "Pause", prenom: "Test", email: "pause@example.com", pseudo: "pause_test", role: "student" });
    token = (await login()).body.token;
    other = (await loginAs("PROF001")).body.token;
  });
  after(async () => {
    await db.query("DELETE FROM messages WHERE sender_id = $1", [id]);
    await db.query("DELETE FROM users WHERE id = $1", [id]);
  });

  it("needs the password", async () => {
    expect((await deactivate("wrong")).status).to.equal(400);
    expect(await visible()).to.deep.equal([1, 1, 1, 200]);
  });

  it("hides the member and signs them out, but keeps the conversations of others", async () => {
    await db.query("INSERT INTO messages (sender_id, receiver_id, content) VALUES ($1, $2, $3)", [id, SEED_IDS.teacher, encrypt("à bientôt")]);
    await db.query("INSERT INTO push_subscriptions (user_id, endpoint, endpoint_lookup, auth_key, p256dh_key) VALUES ($1, 'e', $2, 'a', 'p')", [id, "8".repeat(64)]);
    expect((await deactivate("password")).status).to.equal(200);
    // Still listed for the teacher, who has a conversation with them; not for anybody else.
    expect(await visible()).to.deep.equal([0, 1, 1, 404]);
    const developer = (await loginAs("DEV001")).body.token;
    expect((await request(app).get("/api/messages/contacts?q=STD98303").set(as(developer))).body.total).to.equal(0);
    expect((await request(app).get("/api/auth/me").set(as(token))).status).to.equal(401);
    expect((await db.query("SELECT 1 FROM push_subscriptions WHERE user_id = $1", [id])).rowCount).to.equal(0);
    const thread = await request(app).get(`/api/messages/private/${id}`).set(as(other));
    expect(thread.body.map((m) => m.content)).to.deep.equal(["à bientôt"]);
  });

  it("comes back by logging in, and only with the right password", async () => {
    await request(app).post("/api/auth/login").send({ ref: "STD98303", password: "wrong" });
    expect((await visible())[3]).to.equal(404);
    expect((await login()).status).to.equal(200);
    expect(await visible()).to.deep.equal([1, 1, 1, 200]);
  });
});
