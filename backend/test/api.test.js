const chai = require("chai");
const request = require("supertest");
const app = require("../server");

const { expect } = chai;

let adminToken = "";
let agent;
let loginResponse;

before(async () => {
  agent = request.agent(app);
  try {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "ADMIN001", password: "password" });
    adminToken = res.body.token || "";
    loginResponse = res.body;
  } catch {
    adminToken = "";
    loginResponse = {};
  }
});

// Auth tests
describe("AUTH", () => {
  it("LOGIN réussi admin", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "ADMIN001", password: "password" });
    expect(res.status).to.equal(200);
    expect(res.body).to.have.property("token");
  });

  it("LOGIN mauvais mot de passe → 401", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "ADMIN001", password: "mauvaismdp" });
    expect(res.status).to.equal(401);
  });

  it("LOGIN référence inexistante → 401", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "STD99999", password: "test" });
    expect(res.status).to.equal(401);
    expect(res.body).to.have.property("error", "Identifiant ou mot de passe incorrect.");
  });

  it("LOGIN identifiant inconnu → 401 générique", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "INCONNU999", password: "test" });
    expect(res.status).to.equal(401);
  });

  it("LOGIN champs manquants → 400", async () => {
    const res = await agent.post("/api/auth/login").send({ ref: "ADMIN001" });
    expect(res.status).to.equal(400);
  });

  it("GET /auth/me sans token → 401", async () => {
    const res = await agent.get("/api/auth/me");
    expect(res.status).to.equal(401);
  });

  it("GET /auth/me avec token valide → 200", async () => {
    const res = await agent
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(200);
    expect(res.body).to.have.property("id");
    expect(res.body).to.have.property("avatar");
  });

  it("GET /auth/me avec token invalide → 401", async () => {
    const res = await agent
      .get("/api/auth/me")
      .set("Authorization", "Bearer tokenbidon123");
    expect(res.status).to.equal(401);
  });

  it("POST /auth/forgot-password sans email → 400", async () => {
    const res = await agent.post("/api/auth/forgot-password").send({});
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error", "Email requis.");
  });

  it("POST /auth/forgot-password avec email inconnu → 200 (ne revele pas)", async () => {
    const res = await agent
      .post("/api/auth/forgot-password")
      .send({ email: "inconnu@test.com" });
    expect(res.status).to.equal(200);
    expect(res.body).to.have.property("message");
  });

  it("POST /auth/forgot-password/verify-code sans email → 400", async () => {
    const res = await agent.post("/api/auth/forgot-password/verify-code").send({ code: "ABC123" });
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error", "Email et code requis.");
  });

  it("POST /auth/forgot-password/verify-code sans code → 400", async () => {
    const res = await agent.post("/api/auth/forgot-password/verify-code").send({ email: "test@test.com" });
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error", "Email et code requis.");
  });

  it("POST /auth/forgot-password/verify-code avec email inconnu → même 400 qu'un code faux", async () => {
    const res = await agent
      .post("/api/auth/forgot-password/verify-code")
      .send({ email: "inconnu@test.com", code: "ABC123" });
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error");
  });

  it("GET /auth/reset-password/:token existe → 400 pour token invalide", async () => {
    const res = await agent.get("/api/auth/reset-password/token-invalide");
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error", "Lien invalide ou expiré.");
  });

  it("POST /auth/reset-password existe et valide les champs → 400", async () => {
    const res = await agent.post("/api/auth/reset-password").send({});
    expect(res.status).to.equal(400);
    expect(res.body).to.have.property("error", "Token et mot de passe requis.");
  });
});

// Security — SQL injection & XSS
describe("SÉCURITÉ — Injection SQL", () => {
  it("Injection SQL dans login ref → pas de bypass", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "' OR 1=1--", password: "test" });
    expect(res.status).to.equal(401);
  });

  it("Injection SQL dans password → pas de bypass", async () => {
    const res = await agent
      .post("/api/auth/login")
      .send({ ref: "ADMIN001", password: "' OR '1'='1" });
    expect(res.status).to.equal(401);
  });

  it("XSS dans message → stocké mais pas exécuté", async () => {
    const res = await agent
      .post("/api/messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ content: "<script>alert('xss')</script>", is_global: true });
    expect(res.status).to.equal(201);
    expect(res.body.content).to.include("<script>");
  });
});

// Admin access & privilege escalation
describe("ADMIN — Accès et privilege escalation", () => {
  it("GET /admin/stats sans token → 401", async () => {
    const res = await agent.get("/api/admin/stats");
    expect(res.status).to.equal(401);
  });

  it("GET /admin/stats avec token admin → 200", async () => {
    const res = await agent
      .get("/api/admin/stats")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(200);
    expect(res.body).to.have.property("total_users");
    expect(res.body).to.have.property("total_messages");
  });

  it("GET /admin/users sans token → 401", async () => {
    const res = await agent.get("/api/admin/users");
    expect(res.status).to.equal(401);
  });

  it("POST /admin/invitations avec token admin → 201", async () => {
    const res = await agent
      .post("/api/admin/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ role: "student" });
    expect(res.status).to.equal(201);
    expect(res.body).to.have.property("code");
  });
});

// Messages API
describe("MESSAGES", () => {
  it("GET /messages/global sans token → 401", async () => {
    const res = await agent.get("/api/messages/global");
    expect(res.status).to.equal(401);
  });

  it("GET /messages/global avec token → 200", async () => {
    const res = await agent
      .get("/api/messages/global")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(200);
    expect(res.body).to.be.an("array");
  });

  it("POST /messages sans contenu → 400", async () => {
    const res = await agent
      .post("/api/messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ content: "", is_global: true });
    expect(res.status).to.equal(400);
  });

  it("POST /messages global → 201", async () => {
    const res = await agent
      .post("/api/messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ content: "Test message Mocha", is_global: true });
    expect(res.status).to.equal(201);
    expect(res.body).to.have.property("id");
  });

  it("POST /messages privé sans receiver_id → 400", async () => {
    const res = await agent
      .post("/api/messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ content: "Test privé", is_global: false });
    expect(res.status).to.equal(400);
  });

  it("GET /messages/search sans token → 401", async () => {
    const res = await agent.get("/api/messages/search?q=test");
    expect(res.status).to.equal(401);
  });
});

// Health check
describe("HEALTH", () => {
  it("GET /api/health → 200", async () => {
    const res = await agent.get("/api/health");
    expect(res.status).to.equal(200);
    expect(res.body).to.have.property("status", "ok");
  });
});

// Alumni — feature removed
describe("ALUMNI — supprimé", () => {
  it("GET /api/alumni-spotlight → 404 (route supprimée)", async () => {
    const res = await agent.get("/api/alumni-spotlight");
    expect(res.status).to.equal(404);
  });

  it("POST /api/admin/invitations { role: alumni } → 400", async () => {
    const res = await agent
      .post("/api/admin/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ role: "alumni" });
    expect(res.status).to.equal(400);
  });

  it("POST /api/admin/alumni-upgrade → 404 (route supprimée)", async () => {
    const res = await agent
      .post("/api/admin/alumni-upgrade")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(404);
  });
});
