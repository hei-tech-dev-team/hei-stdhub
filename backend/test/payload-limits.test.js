const chai = require("chai");
const request = require("supertest");
const app = require("../server");

const { expect } = chai;

describe("PAYLOAD LIMITS (#140)", () => {
  let token;

  before(async () => {
    const res = await request(app).post("/api/auth/login").send({ ref: "PROF001", password: "password" });
    token = res.body.token;
  });

  const post = (url, body) =>
    request(app).post(url).set("Authorization", `Bearer ${token}`).send(body);

  it("refuses a JSON body over 100 kB with a JSON 413", async () => {
    const res = await post("/api/messages", { content: "x".repeat(120 * 1024), is_global: true });
    expect(res.status).to.equal(413);
    expect(res.body).to.have.property("error");
  });

  it("refuses a chat message over 2000 characters", async () => {
    const res = await post("/api/messages", { content: "x".repeat(2001), is_global: true });
    expect(res.status).to.equal(400);
    expect(res.body.error).to.include("content");
  });

  it("returns 400, not 500, for a suggestion title longer than the column", async () => {
    const res = await post("/api/suggestions", { titre: "t".repeat(256), contenu: "c" });
    expect(res.status).to.equal(400);
  });

  it("refuses an oversized pseudo", async () => {
    const res = await request(app)
      .patch("/api/auth/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ pseudo: "p".repeat(51) });
    expect(res.status).to.equal(400);
  });

  it("refuses an oversized password at login without hashing it", async () => {
    const res = await request(app).post("/api/auth/login").send({ ref: "PROF001", password: "x".repeat(129) });
    expect(res.status).to.equal(400);
  });

  it("still accepts a message at the limit", async () => {
    const res = await post("/api/messages", { content: "x".repeat(2000), is_global: true });
    expect(res.status).to.equal(201);
  });
});
