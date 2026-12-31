const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { encrypt, decrypt } = require("../services/crypto");
const { UNKNOWN_ID } = require("./helpers/ids");
const { loginAs } = require("./helpers/login");

describe("CONTENT REPORTS AND REVIEW QUEUE (#161)", function () {
  this.timeout(15000);
  const ids = {};
  const tokens = {};
  const call = (method, path, token, body) =>
    request(app)[method](`/api/moderation${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const report = (token, kind, id, reason = "Insultes") => call("post", "/reports", token, { kind, target_id: id, reason });
  const resolve = (token, kind, id, action) => call("post", `/reports/${kind}/${id}/resolve`, token, { action });
  const queue = async (token) => (await call("get", "/reports", token)).body.items;
  const inQueue = async (token, id) => (await queue(token)).find((r) => r.target_id === id);
  const audit = async (action, id) =>
    (await db.query("SELECT actor_id, details FROM admin_audit_log WHERE action = $1 AND target_id = $2", [action, id])).rows;
  const alerts = async (userId) =>
    (await db.query("SELECT id, title FROM push_notifications WHERE user_id = $1 AND type = 'security'", [userId])).rows
      .filter((n) => decrypt(n.title) === "Nouveau signalement")
      .map((n) => n.id);
  const insert = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
  const message = (from, to, content) =>
    insert("INSERT INTO messages (sender_id, receiver_id, is_global, content) VALUES ($1, $2, $2::uuid IS NULL, $3)", [from, to, encrypt(content)]);

  const clearAlerts = async () => {
    for (const id of [SEED_IDS.admin, SEED_IDS.developer]) await db.query("DELETE FROM push_notifications WHERE id = ANY($1)", [await alerts(id)]);
  };

  before(async () => {
    await db.query("DELETE FROM content_reports");
    await clearAlerts();
    for (const [name, ref] of [["student", "STD25001"], ["teacher", "PROF001"], ["admin", "ADMIN001"], ["dev", "DEV001"]])
      tokens[name] = (await loginAs(ref)).body.token;
    ids.post = await insert("INSERT INTO posts (author_id, type, content) VALUES ($1, 'post', 'texte signalé')", [SEED_IDS.student]);
    ids.global = await message(SEED_IDS.student, null, "message public");
    ids.private = await message(SEED_IDS.student, SEED_IDS.teacher, "message privé");
    ids.other = await message(SEED_IDS.student, SEED_IDS.developer, "pas pour le prof");
    ids.adminPost = await insert("INSERT INTO posts (author_id, type, content) VALUES ($1, 'post', 'post admin')", [SEED_IDS.admin]);
    ids.devPost = await insert("INSERT INTO posts (author_id, type, content) VALUES ($1, 'post', 'post dev')", [SEED_IDS.developer]);
  });
  after(async () => {
    await db.query("DELETE FROM content_reports");
    await db.query("DELETE FROM posts WHERE id = ANY($1)", [[ids.post, ids.adminPost, ids.devPost]]);
    await db.query("DELETE FROM messages WHERE id = ANY($1)", [[ids.global, ids.private, ids.other]]);
    await db.query("UPDATE users SET suspended_at = NULL WHERE id = $1", [SEED_IDS.student]);
    await clearAlerts();
  });

  it("keeps the queue for admins and developers", async () => {
    expect((await request(app).get("/api/moderation/reports")).status).to.equal(401);
    for (const token of [tokens.student, tokens.teacher]) {
      expect((await call("get", "/reports", token)).status).to.equal(403);
      expect((await resolve(token, "post", ids.post, "dismiss")).status).to.equal(403);
    }
  });

  it("only takes what the member can see and did not write", async () => {
    expect((await call("post", "/reports", tokens.teacher, { kind: "post", target_id: ids.post })).body.error).to.equal("Motif requis.");
    expect((await report(tokens.teacher, "comment", ids.post)).status).to.equal(400);
    expect((await report(tokens.teacher, "message", ids.other)).status).to.equal(404);
    expect((await report(tokens.teacher, "post", UNKNOWN_ID)).status).to.equal(404);
    expect((await report(tokens.student, "post", ids.post)).status).to.equal(404);
    expect((await report(tokens.student, "message", ids.private)).status).to.equal(404);
    expect((await report(tokens.student, "user", SEED_IDS.student)).status).to.equal(404);
    expect(await queue(tokens.dev)).to.deep.equal([]);
  });

  it("groups the reports of a target, encrypts them and tells the admins", async () => {
    expect((await report(tokens.teacher, "post", ids.post, "Insultes")).status).to.equal(201);
    expect((await report(tokens.teacher, "post", ids.post, "Encore")).status).to.equal(201);
    expect((await report(tokens.dev, "post", ids.post, "Spam")).status).to.equal(201);
    const item = await inQueue(tokens.admin, ids.post);
    expect(item).to.include({ kind: "post", content: "texte signalé", author_ref: "STD25001", removable: true });
    expect(item.reports).to.deep.equal([{ ref: "PROF001", reason: "Insultes" }, { ref: "DEV001", reason: "Spam" }]);
    const { rows } = await db.query("SELECT reason, content FROM content_reports WHERE target_id = $1", [ids.post]);
    for (const row of rows) expect(`${row.reason}${row.content}`).to.not.match(/Insultes|Spam|texte/);
    expect(await alerts(SEED_IDS.admin)).to.have.length(2);
  });

  it("shows a private message only once its recipient reported it", async () => {
    expect(await inQueue(tokens.admin, ids.private)).to.equal(undefined);
    expect((await report(tokens.teacher, "message", ids.private)).status).to.equal(201);
    expect((await inQueue(tokens.admin, ids.private)).content).to.equal("message privé");
  });

  it("keeps the reported text when its author deletes the message", async () => {
    await report(tokens.teacher, "message", ids.global);
    await db.query("DELETE FROM messages WHERE id = $1", [ids.global]);
    expect(await inQueue(tokens.admin, ids.global)).to.include({ content: "message public", removable: false });
  });

  it("hides from an admin what is about an admin or a developer, and from anyone what is about them", async () => {
    await report(tokens.student, "post", ids.adminPost);
    await report(tokens.student, "post", ids.devPost);
    expect(await inQueue(tokens.admin, ids.adminPost)).to.equal(undefined);
    expect(await inQueue(tokens.admin, ids.devPost)).to.equal(undefined);
    expect((await resolve(tokens.admin, "post", ids.adminPost, "dismiss")).status).to.equal(404);
    expect(await inQueue(tokens.dev, ids.adminPost)).to.be.an("object");
    expect(await inQueue(tokens.dev, ids.devPost)).to.equal(undefined);
    expect((await resolve(tokens.dev, "post", ids.devPost, "dismiss")).status).to.equal(404);
  });

  it("dismisses without touching the content, and records it", async () => {
    expect((await resolve(tokens.dev, "post", ids.adminPost, "dismiss")).status).to.equal(200);
    expect((await resolve(tokens.dev, "post", ids.adminPost, "dismiss")).status).to.equal(404);
    expect((await db.query("SELECT deleted_at FROM posts WHERE id = $1", [ids.adminPost])).rows[0].deleted_at).to.equal(null);
    const [entry] = await audit("moderation.report.dismiss", ids.adminPost);
    expect(entry.actor_id).to.equal(SEED_IDS.developer);
    expect(JSON.parse(decrypt(entry.details))).to.deep.equal({ kind: "post", author: "ADMIN001", reports: [{ by: "STD25001", reason: "Insultes" }] });
  });

  it("needs a fresh 2FA code to remove or suspend", async () => {
    // Aged before its first use: sessions are cached for a few seconds.
    const token = (await loginAs("ADMIN001")).body.token;
    await db.query("UPDATE sessions SET two_factor_at = NOW() - INTERVAL '6 minutes' WHERE user_id = $1", [SEED_IDS.admin]);
    for (const action of ["remove", "suspend"]) expect((await resolve(token, "post", ids.post, action)).body.code).to.equal("STEP_UP_REQUIRED");
    expect(await inQueue(tokens.dev, ids.post)).to.be.an("object");
    tokens.admin = (await loginAs("ADMIN001")).body.token;
  });

  it("removes the reported post and private message, without copying the text to the audit log", async () => {
    for (const [kind, id] of [["post", ids.post], ["message", ids.private]]) {
      expect((await resolve(tokens.admin, kind, id, "remove")).status).to.equal(200);
      expect(await inQueue(tokens.admin, id)).to.equal(undefined);
      const [entry] = await audit("moderation.report.remove", id);
      expect(decrypt(entry.details)).to.not.match(/texte signalé|message privé/);
    }
    expect((await db.query("SELECT 1 FROM messages WHERE id = $1", [ids.private])).rows).to.have.length(0);
    expect((await db.query("SELECT deleted_at FROM posts WHERE id = $1", [ids.post])).rows[0].deleted_at).to.not.equal(null);
  });

  it("suspends a reported member, who is signed out and cannot sign in", async () => {
    const before = await audit("moderation.report.suspend", SEED_IDS.student);
    await report(tokens.teacher, "user", SEED_IDS.student, "Harcèlement");
    expect((await resolve(tokens.admin, "user", SEED_IDS.student, "remove")).status).to.equal(400);
    expect((await resolve(tokens.admin, "user", SEED_IDS.student, "suspend")).status).to.equal(200);
    expect((await report(tokens.student, "post", ids.devPost)).status).to.equal(401);
    expect((await request(app).post("/api/auth/login").send({ ref: "STD25001", password: "password" })).status).to.equal(401);
    expect(await audit("moderation.report.suspend", SEED_IDS.student)).to.have.length(before.length + 1);
  });
});
