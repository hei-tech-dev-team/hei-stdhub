const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const { contentMatchesType } = require("../services/storage");

const { expect } = chai;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

describe("UPLOADS — content checked against magic bytes (#138)", () => {
  describe("contentMatchesType", () => {
    const ok = (mimetype, buffer) => contentMatchesType({ mimetype, buffer });

    it("accepts files whose bytes match the declared type", () => {
      expect(ok("image/png", PNG_1X1)).to.equal(true);
      expect(ok("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).to.equal(true);
      expect(ok("image/webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).to.equal(true);
      expect(ok("application/pdf", Buffer.from("%PDF-1.7"))).to.equal(true);
      expect(ok("application/vnd.openxmlformats-officedocument.wordprocessingml.document", Buffer.from([0x50, 0x4b, 3, 4, 0]))).to.equal(true);
      expect(ok("text/csv", Buffer.from("nom;note\nRakoto;15\n"))).to.equal(true);
    });

    it("rejects a mismatch, a binary 'text' file and an unknown type", () => {
      expect(ok("image/png", Buffer.from("<script>alert(1)</script>"))).to.equal(false);
      expect(ok("application/pdf", PNG_1X1)).to.equal(false);
      expect(ok("text/plain", Buffer.from([0x41, 0x00, 0x42]))).to.equal(false);
      expect(ok("text/plain", Buffer.from([0xff, 0xfe, 0xfd]))).to.equal(false);
      expect(ok("text/html", Buffer.from("<p>hi</p>"))).to.equal(false);
    });
  });

  describe("POST /api/messages/upload", () => {
    let token;

    before(async () => {
      const res = await request(app)
        .post("/api/auth/login")
        .send({ ref: "STD25001", password: "password" });
      token = res.body.token;
    });

    const upload = (buffer, filename, contentType) =>
      request(app)
        .post("/api/messages/upload")
        .set("Authorization", `Bearer ${token}`)
        .attach("file", buffer, { filename, contentType });

    it("rejects HTML disguised as a PNG", async () => {
      const res = await upload(Buffer.from("<script>alert(1)</script>"), "x.png", "image/png");
      expect(res.status).to.equal(400);
    });

    it("stores a real PNG under a server-generated name and extension", async () => {
      const res = await upload(PNG_1X1, "evil.html", "image/png");
      expect(res.status).to.equal(200);
      expect(res.body.url).to.match(/\/uploads\/chat\/[0-9a-f]{32}\.png$/);
    });
  });
});
