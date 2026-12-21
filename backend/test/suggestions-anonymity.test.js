const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");

const { expect } = chai;

// bcrypt hash of "password", same as db/seed.dev.sql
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
    await db.query(
      `INSERT INTO users (ref, nom, prenom, email, pseudo, password, role)
       VALUES ($1, 'Bde', 'Test', 'hei.bde187@gmail.com', 'bde187', $2, 'bde')
       ON CONFLICT (ref) DO NOTHING`,
      [bdeRef, PASSWORD_HASH],
    );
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
    await db.query("DELETE FROM suggestions WHERE titre = 'Suggestion anonyme #187'");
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
});
