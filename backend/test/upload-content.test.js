const chai = require("chai");
const fs = require("fs");
const path = require("path");
const request = require("supertest");
const sharp = require("sharp");
const app = require("../server");
const db = require("../db");
const { lookup } = require("../services/crypto");
const { consumeBudget } = require("../services/rateLimit");
const { contentMatchesType } = require("../services/storage");
const { SEED_IDS } = require("./helpers/ids");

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

    const stored = (url) => fs.readFileSync(path.join(__dirname, "..", url.slice(url.indexOf("/uploads/"))));

    it("strips EXIF and GPS from a photo and applies its orientation", async () => {
      const photo = await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } })
        .jpeg()
        .withExif({ IFD0: { Make: "SecretPhone" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "18/1 52/1 0/1" } })
        .withMetadata({ orientation: 6 })
        .toBuffer();
      expect((await sharp(photo).metadata()).exif).to.be.an.instanceOf(Buffer);

      const res = await upload(photo, "photo.jpg", "image/jpeg");
      expect(res.status).to.equal(200);
      const meta = await sharp(stored(res.body.url)).metadata();
      expect(meta.exif).to.equal(undefined);
      expect(meta.format).to.equal("jpeg");
      expect([meta.width, meta.height]).to.deep.equal([20, 40]);
    });

    it("keeps every frame of an animated GIF", async () => {
      const frame = (color) =>
        sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer();
      const gif = await sharp(await Promise.all(["red", "blue"].map(frame)), { join: { animated: true } }).gif().toBuffer();
      const res = await upload(gif, "a.gif", "image/gif");
      expect(res.status).to.equal(200);
      expect((await sharp(stored(res.body.url), { animated: true }).metadata()).pages).to.equal(2);
    });

    it("rejects a corrupted image", async () => {
      const res = await upload(PNG_1X1.subarray(0, 20), "x.png", "image/png");
      expect(res.status).to.equal(400);
      expect(res.body.error).to.equal("Image illisible ou trop grande.");
    });

    it("refuses uploads in production without Cloudinary", async () => {
      process.env.NODE_ENV = "production";
      try {
        expect((await upload(PNG_1X1, "x.png", "image/png")).status).to.equal(503);
      } finally {
        process.env.NODE_ENV = "test";
      }
    });

    it("answers 429 once the account's daily quota is used", async () => {
      const key = lookup(`upload-bytes:user:${SEED_IDS.student}`);
      await db.query("UPDATE rate_limits SET hits = $2 WHERE key = $1", [key, 100 * 1024 * 1024]);
      try {
        const res = await upload(PNG_1X1, "x.png", "image/png");
        expect(res.status).to.equal(429);
        expect(res.body.error).to.include("100 Mo");
      } finally {
        await db.query("DELETE FROM rate_limits WHERE key = $1", [key]);
      }
    });
  });

  describe("consumeBudget", () => {
    it("never overshoots with parallel uploads, keeps accounts apart and resets", async () => {
      const key = `budget-${Date.now()}`;
      const results = await Promise.all(Array.from({ length: 8 }, () => consumeBudget(key, 30, 100, 60_000)));
      expect(results.filter(Boolean)).to.have.length(3);
      expect(await consumeBudget(key, 10, 100, 60_000)).to.equal(true); // refused uploads were not counted
      expect(await consumeBudget(`${key}-other`, 30, 100, 60_000)).to.equal(true);
      await db.query("UPDATE rate_limits SET reset_at = NOW() WHERE key = $1", [lookup(key)]);
      expect(await consumeBudget(key, 100, 100, 60_000)).to.equal(true);
      await db.query("DELETE FROM rate_limits WHERE key = ANY($1)", [[lookup(key), lookup(`${key}-other`)]]);
    });
  });
});
