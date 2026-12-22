const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");
const { decrypt } = require("../services/crypto");
const { UNKNOWN_ID } = require("./helpers/ids");

const { expect } = chai;

// bcrypt hash of "password", same as db/seed.dev.js
const PASSWORD_HASH = "$2b$10$gjbcSWvJAI698s1zi3ZVxOrvjzbkaAqZIK8jEkDSf6ixszON.EWji";

const login = async (ref) => {
  const res = await request(app).post("/api/auth/login").send({ ref, password: "password" });
  return res.body.token || "";
};

describe("SUGGESTIONS — anonymous authors stay anonymous to the BDE (#187)", () => {
  const bdeRef = "STD99187";
  let bdeToken;
  let teacherToken;
  let anonId;
  let teacherId;

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = $1", [bdeRef]);
    await insertUser(db, {
      ref: bdeRef, nom: "Bde", prenom: "Test", email: "hei.bde187@gmail.com",
      pseudo: "bde187", password: PASSWORD_HASH, role: "bde",
    });
    [bdeToken, teacherToken] = await Promise.all([login(bdeRef), login("PROF001")]);
    teacherId = (await db.query("SELECT id FROM users WHERE ref = 'PROF001'")).rows[0].id;

    const res = await request(app)
      .post("/api/suggestions")
      .set("Authorization", `Bearer ${teacherToken}`)
      .send({ titre: "Suggestion anonyme #187", contenu: "contenu", anonyme: true });
    expect(res.status).to.equal(201);
    anonId = res.body.id;
  });

  after(async () => {
    await db.query("DELETE FROM suggestions WHERE id = $1", [anonId]);
    await db.query("DELETE FROM posts WHERE as_bde");
    await db.query("DELETE FROM users WHERE ref = $1", [bdeRef]);
  });

  const assertNoIdentifier = (s) => {
    expect(s).to.not.have.property("student_id");
    expect(s.nom).to.equal("Anonyme");
    expect(s.prenom).to.equal("");
    expect(s.email).to.equal("");
    expect(s.ref).to.equal("");
    expect(s.auteur_role).to.equal(null);
    expect(JSON.stringify(s)).to.not.include(`"${teacherId}"`).and.not.include("PROF001");
  };

  it("lists an anonymous suggestion without any author identifier", async () => {
    const res = await request(app)
      .get("/api/suggestions")
      .set("Authorization", `Bearer ${bdeToken}`);
    expect(res.status).to.equal(200);
    const s = res.body.suggestions.find((x) => x.id === anonId);
    expect(s, "suggestion listed").to.exist;
    assertNoIdentifier(s);
  });

  it("does not return the author id when the BDE reviews it", async () => {
    const res = await request(app)
      .patch(`/api/suggestions/${anonId}`)
      .set("Authorization", `Bearer ${bdeToken}`)
      .send({ statut: "accepte" });
    expect(res.status).to.equal(200);
    expect(res.body).to.not.have.property("student_id");
  });

  it("archives processed suggestions on confirm instead of deleting them", async () => {
    const res = await request(app)
      .post("/api/suggestions/confirm")
      .set("Authorization", `Bearer ${bdeToken}`);
    expect(res.status).to.equal(200);
    const confirmed = res.body.suggestions.find((x) => x.id === anonId);
    assertNoIdentifier(confirmed);

    const { rows } = await db.query("SELECT archived_at FROM suggestions WHERE id = $1", [anonId]);
    expect(rows, "row kept").to.have.length(1);
    expect(rows[0].archived_at).to.not.equal(null);

    const list = await request(app)
      .get("/api/suggestions")
      .set("Authorization", `Bearer ${bdeToken}`);
    expect(list.body.suggestions.map((x) => x.id)).to.not.include(anonId);
  });

  it("stores no readable author id for an anonymous suggestion", async () => {
    const { rows } = await db.query("SELECT * FROM suggestions WHERE id = $1", [anonId]);
    expect(rows[0].student_id).to.equal(null);
    expect(JSON.stringify(rows[0])).to.not.include(teacherId);
    expect(decrypt(rows[0].anonymous_author)).to.equal(teacherId);
  });

  it("publishes the summary as a BDE announcement, not as a personal message", async () => {
    const { rows: messages } = await db.query(
      "SELECT 1 FROM messages m JOIN users u ON u.id = m.sender_id WHERE u.ref = $1", [bdeRef]);
    expect(messages).to.have.length(0);

    const feed = await request(app)
      .get("/api/posts?type=announcement")
      .set("Authorization", `Bearer ${teacherToken}`);
    const post = feed.body.data.find((p) => p.as_bde);
    expect(post.title).to.include("Retour du BDE");
    expect(post.content).to.include("Suggestion anonyme #187");
    expect(post.author_id).to.equal(null);
    expect(post.author).to.include({ id: null, ref: null, pseudo: "BDE", role: "bde" });
  });

  it("publishes the summary once when two members confirm together", async () => {
    const created = await request(app)
      .post("/api/suggestions")
      .set("Authorization", `Bearer ${teacherToken}`)
      .send({ titre: "Double confirmation", contenu: "contenu" });
    await db.query("UPDATE suggestions SET statut = 'accepte' WHERE id = $1", [created.body.id]);
    const confirm = () =>
      request(app).post("/api/suggestions/confirm").set("Authorization", `Bearer ${bdeToken}`);
    const statuses = (await Promise.all([confirm(), confirm()])).map((r) => r.status);
    expect(statuses.sort()).to.deep.equal([200, 400]);
    await db.query("DELETE FROM suggestions WHERE id = $1", [created.body.id]);
  });

  describe("POST /:id/author", () => {
    const reveal = (token, id, body = { reason: "Menaces" }) =>
      request(app).post(`/api/suggestions/${id}/author`).set("Authorization", `Bearer ${token}`).send(body);
    const audits = async () =>
      (await db.query(
        "SELECT details FROM admin_audit_log WHERE action = 'suggestion.author.reveal' AND target_id = $1", [anonId])).rows;
    let devToken;

    before(async () => {
      devToken = await login("DEV001");
    });

    it("is refused to the BDE and to admins", async () => {
      const adminToken = await login("ADMIN001");
      expect((await reveal(bdeToken, anonId)).status).to.equal(403);
      expect((await reveal(adminToken, anonId)).status).to.equal(403);
      expect(await audits()).to.have.length(0);
    });

    it("requires a reason and an existing anonymous suggestion", async () => {
      expect((await reveal(devToken, anonId, { reason: "  " })).status).to.equal(400);
      expect((await reveal(devToken, UNKNOWN_ID)).status).to.equal(404);
      expect(await audits()).to.have.length(0);
    });

    it("gives the author to a developer and records it with the reason", async () => {
      const res = await reveal(devToken, anonId);
      expect(res.status).to.equal(200);
      expect(res.body).to.include({ id: teacherId, ref: "PROF001" });
      const rows = await audits();
      expect(rows).to.have.length(1);
      expect(JSON.parse(decrypt(rows[0].details)).reason).to.equal("Menaces");
    });

    it("reveals nothing when the audit log cannot be written", async () => {
      const query = db.query;
      db.query = (sql, ...args) =>
        /INSERT INTO admin_audit_log/.test(sql) ? Promise.reject(new Error("audit down")) : query.call(db, sql, ...args);
      try {
        const res = await reveal(devToken, anonId);
        expect(res.status).to.equal(500);
        expect(JSON.stringify(res.body)).to.not.include("PROF001");
      } finally {
        db.query = query;
      }
    });
  });
});
