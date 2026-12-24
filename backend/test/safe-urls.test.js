const chai = require("chai");
const request = require("supertest");
const app = require("../server");

const { expect } = chai;

describe("USER-SUPPLIED URLS (#139)", () => {
  let token;
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;

  after(() => {
    if (cloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
    else process.env.CLOUDINARY_CLOUD_NAME = cloud;
  });

  before(async () => {
    process.env.CLOUDINARY_CLOUD_NAME = "hei-test";
    const res = await request(app).post("/api/auth/login").send({ ref: "PROF001", password: "password" });
    token = res.body.token;
  });

  const post = (url, body) => request(app).post(url).set("Authorization", `Bearer ${token}`).send(body);

  for (const url of ["javascript:alert(1)", "http://example.com/cours.pdf", "data:text/html,x", "pas une url"]) {
    it(`refuses the support link ${url}`, async () => {
      const res = await post("/api/supports", { ue: "WEB1", label: "lien #139", url });
      expect(res.status).to.equal(400);
    });
  }

  it("accepts an https support link", async () => {
    const res = await post("/api/supports", { ue: "WEB1", label: "lien #139", url: "https://example.com/cours.pdf" });
    expect(res.status).to.equal(201);
  });

  for (const content of [
    "[FILE:x.png:javascript:alert(1):img:10]",
    "[FILE:x.png:https://evil.example/x.png:img:10]",
    "[FILE:x.png:http://res.cloudinary.com/hei-test/image/upload/x.png:img:10]",
    "[FILE:x.png:https://res.cloudinary.com/someone-else/image/upload/x.png:img:10]",
    "[FILE:x.png:https://res.cloudinary.com/hei-test-2/image/upload/x.png:img:10]",
    "[FILE:x.png:https://res.cloudinary.com/hei-test/../someone-else/x.png:img:10]",
    "[FILE:x.png:]",
  ]) {
    it(`refuses the chat attachment ${content}`, async () => {
      const res = await post("/api/messages", { content, is_global: true });
      expect(res.status).to.equal(400);
    });
  }

  it("refuses every Cloudinary link when no cloud is configured", async () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    const res = await post("/api/messages", { content: "[FILE:x.png:https://res.cloudinary.com/undefined/x.png:img:10]", is_global: true });
    process.env.CLOUDINARY_CLOUD_NAME = "hei-test";
    expect(res.status).to.equal(400);
  });

  it("accepts attachments from our Cloudinary cloud and from /uploads", async () => {
    for (const content of [
      "[FILE:x.png:https://res.cloudinary.com/hei-test/image/upload/x.png:img:10]",
      "[FILE:cours.pdf:/uploads/chat/0123456789abcdef0123456789abcdef.pdf:file:10]",
    ]) {
      const res = await post("/api/messages", { content, is_global: true });
      expect(res.status, content).to.equal(201);
    }
  });
});
