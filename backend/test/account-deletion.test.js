const fs = require("fs");
const path = require("path");
const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { encrypt } = require("../services/crypto");
const { eraseDueAccounts } = require("../services/accountDeletion");
const { loginAs } = require("./helpers/login");

const { expect } = chai;
const REF = "STD98304";

describe("ACCOUNT DELETION (#183)", function () {
  this.timeout(10000);
  let id;
  let token;
  let teacher;
  let ids;
  const as = (t) => ({ Authorization: `Bearer ${t}` });
  const login = () => request(app).post("/api/auth/login").send({ ref: REF, password: "password" });
  const post = (path, body = {}) => request(app).post(`/api/account${path}`).set(as(token)).send(body);
  const user = async () => (await db.query("SELECT * FROM users WHERE id = $1", [id])).rows[0];
  const due = () => db.query("UPDATE users SET deletion_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [id]);
  const erase = async (t) => (await request(app).delete(`/api/admin/users/${id}`).set(as(t))).status;

  beforeEach(async () => {
    ids = [];
    id = await insertUser(db, { ref: REF, nom: "Adieu", prenom: "Test", email: "adieu@example.com", pseudo: "adieu_test", role: "student" });
    token = (await login()).body.token;
    teacher = (await loginAs("PROF001")).body.token;
    for (const [from, to, content] of [[id, SEED_IDS.teacher, "envoyé"], [SEED_IDS.teacher, id, "reçu"]]) {
      const { rows } = await db.query("INSERT INTO messages (sender_id, receiver_id, content) VALUES ($1, $2, $3) RETURNING id", [from, to, encrypt(content)]);
      ids.push(rows[0].id);
    }
  });
  afterEach(async () => {
    await db.query("DELETE FROM messages WHERE id = ANY($1::uuid[])", [ids]);
    await db.query("DELETE FROM users WHERE id = $1 OR ref = $2", [id, REF]);
  });

  it("needs the password, hides the account for 30 days and signs it out", async () => {
    expect((await post("/deletion", { password: "wrong" })).status).to.equal(400);
    expect((await user()).deletion_at).to.equal(null);
    expect((await post("/deletion", { password: "password" })).status).to.equal(200);
    const row = await user();
    expect((row.deletion_at - Date.now()) / 86400000).to.be.closeTo(30, 0.1);
    expect((await request(app).get("/api/auth/me").set(as(token))).status).to.equal(401);
    expect((await request(app).get(`/api/auth/user/${REF}`).set(as(teacher))).status).to.equal(404);
  });

  it("lets a pending account do nothing but cancel, which brings it back", async () => {
    await post("/deletion", { password: "password" });
    const back = await login();
    expect(back.body.user.deletion_at).to.be.a("string");
    token = back.body.token;
    expect((await request(app).get("/api/messages/contacts").set(as(token))).body.code).to.equal("DELETION_PENDING");
    expect((await request(app).get(`/api/auth/user/${REF}`).set(as(teacher))).status).to.equal(404);
    expect((await post("/deletion/cancel")).status).to.equal(200);
    expect((await request(app).get("/api/messages/contacts").set(as(token))).status).to.equal(200);
    expect((await request(app).get(`/api/auth/user/${REF}`).set(as(teacher))).status).to.equal(200);
    expect((await post("/deletion/cancel")).status).to.equal(400);
    expect(await eraseDueAccounts()).to.equal(0);
  });

  it("erases only when the delay is over, and keeps the conversation readable", async () => {
    await db.query("INSERT INTO pings (sender_id, receiver_id) VALUES ($1, $2)", [id, SEED_IDS.teacher]);
    await db.query("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2), ($2, $1)", [id, SEED_IDS.teacher]);
    await db.query("INSERT INTO reports (reporter_id, category, description) VALUES ($1, 'bug', $2)", [id, encrypt("x")]);
    await db.query("INSERT INTO content_reports (reporter_id, kind, target_id, author_id, reason) VALUES ($1, 'user', $2, $2, $3), ($2, 'user', $1, $1, $3)", [id, SEED_IDS.teacher, encrypt("x")]);
    await db.query("INSERT INTO suggestions (student_id, titre, contenu) VALUES ($1, $2, $2)", [id, encrypt("x")]);
    await post("/deletion", { password: "password" });
    expect(await eraseDueAccounts()).to.equal(0);
    expect((await user()).ref).to.equal(REF);

    const file = path.join(__dirname, "../uploads/avatars/deletion-test.png");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x");
    await db.query("UPDATE users SET avatar = '/uploads/avatars/deletion-test.png' WHERE id = $1", [id]);

    await due();
    expect(await eraseDueAccounts()).to.equal(1);
    expect(await eraseDueAccounts()).to.equal(0);
    const row = await user();
    expect(row.ref).to.match(/^SUPPR/);
    expect(row.pseudo).to.match(/^Compte supprimé/);
    expect(row.avatar).to.equal(null);
    expect(fs.existsSync(file), "avatar file").to.equal(false);
    expect(row.password).to.equal("!");
    for (const [table, column] of [["sessions", "user_id"], ["pings", "sender_id"], ["user_blocks", "blocker_id"], ["user_blocks", "blocked_id"], ["reports", "reporter_id"], ["content_reports", "reporter_id"], ["content_reports", "author_id"], ["suggestions", "student_id"], ["push_notifications", "user_id"]])
      expect((await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [id])).rowCount, table).to.equal(0);
    expect((await login()).status).to.equal(401);

    const contacts = await request(app).get("/api/messages/contacts").set(as(teacher));
    expect(contacts.body.users.find((c) => c.id === id).pseudo).to.match(/^Compte supprimé/);
    const thread = await request(app).get(`/api/messages/private/${id}`).set(as(teacher));
    expect(thread.body.map((m) => m.content)).to.have.members(["envoyé", "reçu"]);
    const send = await request(app).post("/api/messages").set(as(teacher)).send({ receiver_id: id, content: "là ?" });
    expect(send.status).to.equal(400);
    // The reference and the email are free again.
    const again = await insertUser(db, { ref: REF, nom: "Retour", prenom: "Test", email: "adieu@example.com", pseudo: "adieu_test", role: "student" });
    expect(again).to.not.equal(id);
  });

  it("lets a developer erase someone at once, but not an admin", async () => {
    expect(await erase((await loginAs("ADMIN001")).body.token)).to.equal(403);
    expect((await user()).ref).to.equal(REF);
    const developer = (await loginAs("DEV001")).body.token;
    expect(await erase(developer)).to.equal(200);
    expect((await user()).ref).to.match(/^SUPPR/);
    expect(await erase(developer)).to.equal(404);
    const list = await request(app).get("/api/admin/users?q=SUPPR").set(as(developer));
    expect(list.body.total).to.equal(0);
  });
});
