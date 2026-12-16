const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");

describe("SECURITY HEADERS & CORS (#141)", () => {
  it("sends helmet headers on API responses", async () => {
    const res = await request(app).get("/api/health");
    expect(res.headers["x-content-type-options"]).to.equal("nosniff");
    expect(res.headers["strict-transport-security"]).to.match(/max-age=/);
    expect(res.headers["x-frame-options"]).to.equal("SAMEORIGIN");
    expect(res.headers).to.have.property("content-security-policy");
    expect(res.headers).to.not.have.property("x-powered-by");
    // The SPA lives on another origin and must still load /uploads images.
    expect(res.headers["cross-origin-resource-policy"]).to.equal("cross-origin");
  });

  it("allows CLIENT_URL as a CORS origin", async () => {
    const res = await request(app).get("/api/health").set("Origin", process.env.CLIENT_URL);
    expect(res.headers["access-control-allow-origin"]).to.equal(process.env.CLIENT_URL);
  });

  it("does not allow an unknown origin", async () => {
    const res = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(res.headers).to.not.have.property("access-control-allow-origin");
  });
});
