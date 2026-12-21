const chai = require("chai");
const request = require("supertest");
const app = require("../server");

const { expect } = chai;

const login = async (ref) => {
  const res = await request(app).post("/api/auth/login").send({ ref, password: "password" });
  return res.body.token || "";
};

describe("DEV SUPERUSER — visible member, no debug endpoint (#131)", () => {
  let studentToken;
  let adminToken;

  before(async () => {
    [studentToken, adminToken] = await Promise.all([login("STD25001"), login("ADMIN001")]);
  });

  it("lists developer accounts in search like any member", async () => {
    const res = await request(app)
      .get("/api/messages/search?q=DEV001")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(res.status).to.equal(200);
    expect(res.body.map((u) => u.ref)).to.include("DEV001");
  });

  it("lists developer accounts in contacts with their role", async () => {
    const res = await request(app)
      .get("/api/messages/contacts?q=DEV001")
      .set("Authorization", `Bearer ${studentToken}`);
    expect(res.status).to.equal(200);
    const dev = res.body.users.find((u) => u.ref === "DEV001");
    expect(dev, "developer listed").to.exist;
    expect(dev.role).to.equal("developer");
  });

  it("no longer exposes POST /messages/purge-test", async () => {
    const res = await request(app)
      .post("/api/messages/purge-test")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(404);
  });
});
