const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const { UNKNOWN_ID } = require("./helpers/ids");

const { expect } = chai;

const login = async (ref) => {
  const res = await request(app).post("/api/auth/login").send({ ref, password: "password" });
  return res.body.token || "";
};

describe("SUPPORTS & CUSTOM UES — authorization (#142)", () => {
  let adminToken;
  let teacherToken;

  const addSupport = async (token, label) => {
    const res = await request(app)
      .post("/api/supports")
      .set("Authorization", `Bearer ${token}`)
      .send({ ue: "WEB1", label, url: "https://example.com/support" });
    expect(res.status).to.equal(201);
    return res.body.id;
  };
  const del = (token, id) =>
    request(app).delete(`/api/supports/${id}`).set("Authorization", `Bearer ${token}`);

  before(async () => {
    [adminToken, teacherToken] = await Promise.all([login("ADMIN001"), login("PROF001")]);
  });

  it("forbids a teacher from deleting someone else's support link", async () => {
    const id = await addSupport(adminToken, "lien admin #142");
    expect((await del(teacherToken, id)).status).to.equal(403);
    expect((await del(adminToken, id)).status).to.equal(200);
  });

  it("lets a teacher delete their own link and an admin delete any", async () => {
    const own = await addSupport(teacherToken, "lien prof #142");
    expect((await del(teacherToken, own)).status).to.equal(200);

    const other = await addSupport(teacherToken, "lien prof 2 #142");
    expect((await del(adminToken, other)).status).to.equal(200);
  });

  it("returns 404 for an unknown support link", async () => {
    expect((await del(adminToken, UNKNOWN_ID)).status).to.equal(404);
  });

  it("requires authentication to list custom UEs", async () => {
    expect((await request(app).get("/api/custom-ues")).status).to.equal(401);
    const res = await request(app).get("/api/custom-ues").set("Authorization", `Bearer ${teacherToken}`);
    expect(res.status).to.equal(200);
  });
});

describe("CUSTOM UES — no year or level (#177)", () => {
  let adminToken;

  before(async () => {
    adminToken = await login("ADMIN001");
  });

  it("creates a course unit from its code alone and returns no level", async () => {
    const code = `T${String(Date.now()).slice(-6)}`;
    const res = await request(app)
      .post("/api/custom-ues")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ue: code.toLowerCase(), level: "L2" });
    expect(res.status).to.equal(201);
    expect(res.body.ue).to.equal(code);
    expect(res.body).to.not.have.property("level");

    const list = await request(app).get("/api/custom-ues").set("Authorization", `Bearer ${adminToken}`);
    list.body.forEach((u) => expect(u).to.not.have.property("level"));
  });

  it("refuses an empty code", async () => {
    const res = await request(app)
      .post("/api/custom-ues")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ue: "  " });
    expect(res.status).to.equal(400);
  });
});
