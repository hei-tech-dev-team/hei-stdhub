const chai = require("chai");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { encrypt } = require("../services/crypto");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

describe("DATA EXPORT (#183)", function () {
  this.timeout(10000);
  let id;
  let token;
  const messageIds = [];
  let suggestionId;
  const ask = (password, t = token) =>
    request(app).post("/api/account/export").set("Authorization", `Bearer ${t}`).send({ password });

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = 'STD98302'");
    id = await insertUser(db, { ref: "STD98302", nom: "Éxport", prenom: "Test", email: "export@example.com", pseudo: "export_test", role: "student" });
    token = (await request(app).post("/api/auth/login").send({ ref: "STD98302", password: "password" })).body.token;
    const message = async (from, to, content) => {
      const { rows } = await db.query(
        "INSERT INTO messages (sender_id, receiver_id, content, is_global) VALUES ($1, $2, $3, $4) RETURNING id",
        [from, to, encrypt(content), !to],
      );
      messageIds.push(rows[0].id);
    };
    await message(id, SEED_IDS.teacher, "envoyé");
    await message(SEED_IDS.teacher, id, "reçu");
    await message(id, null, "à tous");
    await message(SEED_IDS.teacher, SEED_IDS.student, "pas pour moi");
    const { rows } = await db.query("INSERT INTO suggestions (student_id, anonymous_author, titre, contenu, anonyme) VALUES (NULL, $1, $2, $3, TRUE) RETURNING id", [encrypt(id), encrypt("anonyme"), encrypt("secret anonyme")]);
    suggestionId = rows[0].id;
  });
  after(async () => {
    await db.query("DELETE FROM messages WHERE id = ANY($1::uuid[])", [messageIds]);
    await db.query("DELETE FROM suggestions WHERE id = $1", [suggestionId]);
    await db.query("DELETE FROM users WHERE id = $1", [id]);
  });

  it("needs the password", async () => {
    expect((await ask("wrong")).status).to.equal(400);
    expect((await ask("")).status).to.equal(400);
  });

  it("returns the member's readable data, nobody else's, and no secret", async () => {
    const res = await ask("password");
    expect(res.status).to.equal(200);
    expect(res.headers["content-disposition"]).to.include("stdhub-STD98302.json");
    expect(res.headers["cache-control"]).to.equal("no-store");
    expect(res.body.profile).to.include({ ref: "STD98302", nom: "Éxport", email: "export@example.com" });
    expect(res.body.private_messages.map((m) => [m.direction, m.content])).to.deep.equal([["sent", "envoyé"], ["received", "reçu"]]);
    expect(res.body.global_messages.map((m) => m.content)).to.deep.equal(["à tous"]);
    expect(res.body.sessions[0].ip).to.be.a("string").that.does.not.match(/^v\d+:/);
    expect(res.text).to.not.include("pas pour moi").and.not.include("secret anonyme");
    expect(res.text).to.not.match(/"(password|token\w*|refresh_token|csrf_token|secret|email_lookup)"|\$2[aby]\$/);
    const { rowCount } = await db.query("SELECT 1 FROM admin_audit_log WHERE action = 'account.export' AND target_id = $1", [id]);
    expect(rowCount).to.equal(1);
  });

  it("asks an enrolled member for a fresh code", async () => {
    const developer = (await loginAs("DEV001")).body.token;
    expect((await ask("password", developer)).status).to.equal(200);
    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE id = $1", [jwt.decode(developer).sid]);
    expect((await ask("password", developer)).body.code).to.equal("STEP_UP_REQUIRED");
  });
});
