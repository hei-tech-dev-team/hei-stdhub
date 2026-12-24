const http = require("http");
const chai = require("chai");
const request = require("supertest");
const { describe, it, before, after } = require("mocha");
const app = require("../server");
const db = require("../db");
const storage = require("../services/storage");
const { insertUser } = require("../db/seed.dev");
const { decrypt } = require("../services/crypto");
const { loginAs } = require("./helpers/login");
const { LIMITS } = require("../../shared/limits");

const { expect } = chai;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const FIXTURES = [
  { key: "a", ref: "STD98601", role: "student", email: "hei.reports.986.a@gmail.com", pseudo: "REPORT986A" },
  { key: "b", ref: "STD98602", role: "student", email: "hei.reports.986.b@gmail.com", pseudo: "REPORT986B" },
  { key: "c", ref: "STD98603", role: "student", email: "hei.reports.986.c@gmail.com", pseudo: "REPORT986C" },
  { key: "admin", ref: "ADMIN986", role: "admin", email: "hei.reports.986.admin@gmail.com", pseudo: "REPORT986ADM" },
  { key: "dev", ref: "DEV986", role: "developer", email: "hei.reports.986.dev@gmail.com", pseudo: "REPORT986DEV" },
];

describe("Reports (#186)", function () {
  this.timeout(30000);

  const users = {};
  const tokens = {};

  before(async () => {
    await db.query("DELETE FROM users WHERE ref = ANY($1)", [FIXTURES.map((f) => f.ref)]);
    for (const fixture of FIXTURES) {
      users[fixture.key] = await insertUser(db, {
        ref: fixture.ref,
        nom: "Reports Test",
        prenom: fixture.key,
        email: fixture.email,
        pseudo: fixture.pseudo,
        role: fixture.role,
      });
    }
    for (const fixture of FIXTURES) {
      const res = await loginAs(fixture.ref);
      if (res.status !== 200 || !res.body.token) {
        throw new Error(`login failed for ${fixture.ref}: ${res.status} ${JSON.stringify(res.body)}`);
      }
      tokens[fixture.key] = res.body.token;
    }
  });

  after(async () => {
    const ids = Object.values(users);
    const { rows } = await db.query(
      "SELECT storage_key, resource_type FROM report_attachments WHERE uploader_id = ANY($1::uuid[])",
      [ids],
    );
    await Promise.all(rows.map((row) => storage.removePrivateFile(row.storage_key, row.resource_type)));
    await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [ids]);
  });

  const as = (key) => ({ Authorization: `Bearer ${tokens[key]}` });

  it("stores whitelisted context, encrypts text and enforces developer-only handling", async () => {
    const context = {
      route: "/user/01940000-0000-7000-8000-000000000002?token=secret#frag",
      app_version: "1.9.3",
      browser: "Chrome",
      os: "Linux",
      time: new Date().toISOString(),
      last_error_id: "req-123",
      authorization: "Bearer must-not-leak",
      message_content: "private chat line",
    };
    const create = await request(app)
      .post("/api/reports")
      .set(as("a"))
      .send({ category: "security", description: "Security detail", context });
    expect(create.status).to.equal(201);
    const id = create.body.report.id;

    const { rows } = await db.query("SELECT * FROM reports WHERE id = $1", [id]);
    expect(rows[0].description).to.not.equal("Security detail");
    expect(decrypt(rows[0].description)).to.equal("Security detail");
    expect(rows[0].context).to.deep.equal({
      route: "/user/[ref]",
      app_version: "1.9.3",
      browser: "Chrome",
      os: "Linux",
      time: context.time,
      received_at: rows[0].context.received_at,
      last_error_id: "req-123",
    });
    expect(rows[0].priority).to.equal("high");
    expect(rows[0].status).to.equal("received");

    const own = await request(app).get(`/api/reports/${id}`).set(as("a"));
    expect(own.status).to.equal(200);
    expect(own.body.events.map((e) => e.type)).to.include("created");

    const other = await request(app).get(`/api/reports/${id}`).set(as("b"));
    expect(other.status).to.equal(404);

    const adminList = await request(app).get("/api/dev/reports").set(as("admin"));
    expect(adminList.status).to.equal(403);
    const adminDetail = await request(app).get(`/api/dev/reports/${id}`).set(as("admin"));
    expect(adminDetail.status).to.equal(403);

    const devList = await request(app).get("/api/dev/reports?category=security").set(as("dev"));
    expect(devList.status).to.equal(200);
    expect(devList.body.reports.map((r) => r.id)).to.include(id);
    const devDetail = await request(app).get(`/api/dev/reports/${id}`).set(as("dev"));
    expect(devDetail.status).to.equal(200);
    expect(devDetail.body.report.category).to.equal("security");

    const { rows: audit } = await db.query(
      "SELECT id FROM admin_audit_log WHERE action = 'report.security.view' AND target_id = $1",
      [id],
    );
    expect(audit).to.have.length(1);
  });

  it("keeps screenshots private and validates file content", async () => {
    const upload = await request(app)
      .post("/api/reports/attachments")
      .set(as("a"))
      .attach("files", PNG, { filename: "capture.png", contentType: "image/png" });
    expect(upload.status).to.equal(201);
    const attachment = upload.body.attachments[0];
    expect(attachment.id).to.be.a("string");
    expect(attachment.mime_type).to.equal("image/png");
    expect(attachment.url).to.equal(undefined);

    const { rows } = await db.query(
      "SELECT storage_key, resource_type FROM report_attachments WHERE id = $1",
      [attachment.id],
    );
    expect(rows[0].storage_key).to.not.match(/^uploads\//);
    expect(storage.privateFileTarget(rows[0].storage_key, rows[0].resource_type).path).to.be.a("string");

    const denied = await request(app).get(`/api/reports/attachments/${attachment.id}`).set(as("b"));
    expect(denied.status).to.equal(404);
    const owner = await request(app).get(`/api/reports/attachments/${attachment.id}`).set(as("a"));
    expect(owner.status).to.equal(200);
    expect(owner.headers["content-type"]).to.match(/image\/png/);
    // With Cloudinary the API relays the image: a redirect would be blocked by the site's CSP.
    const localTarget = storage.privateFileTarget;
    const remote = http.createServer((req, res) => (req.url === "/ok" ? res.end(PNG) : res.writeHead(401).end()));
    await new Promise((resolve) => remote.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${remote.address().port}`;
      storage.privateFileTarget = () => ({ url: `${base}/ok` });
      const relayed = await request(app).get(`/api/reports/attachments/${attachment.id}`).set(as("a"));
      expect(relayed.status).to.equal(200);
      expect(relayed.headers["content-type"]).to.match(/^image\/png/);
      expect(Buffer.compare(relayed.body, PNG)).to.equal(0);
      storage.privateFileTarget = () => ({ url: `${base}/refused` });
      const refused = await request(app).get(`/api/reports/attachments/${attachment.id}`).set(as("a"));
      expect(refused.status).to.equal(404);
    } finally {
      storage.privateFileTarget = localTarget;
      remote.close();
    }

    const dev = await request(app).get(`/api/reports/attachments/${attachment.id}`).set(as("dev"));
    expect(dev.status).to.equal(200);

    const bad = await request(app)
      .post("/api/reports/attachments")
      .set(as("a"))
      .attach("files", Buffer.from("not an image"), { filename: "fake.png", contentType: "image/png" });
    expect(bad.status).to.equal(400);

    const report = await request(app)
      .post("/api/reports")
      .set(as("a"))
      .send({ category: "bug", description: "With screenshot", attachment_ids: [attachment.id] });
    expect(report.status).to.equal(201);
    const detail = await request(app).get(`/api/reports/${report.body.report.id}`).set(as("a"));
    expect(detail.body.attachments).to.have.length(1);
    expect(detail.body.attachments[0].id).to.equal(attachment.id);
    expect(detail.body.attachments[0].url).to.equal(undefined);
  });

  it("merges duplicates without exposing another reporter's thread", async () => {
    const a = await request(app)
      .post("/api/reports")
      .set(as("a"))
      .send({ category: "bug", description: "Report A body" });
    const b = await request(app)
      .post("/api/reports")
      .set(as("b"))
      .send({ category: "bug", description: "Report B body" });
    const idA = a.body.report.id;
    const idB = b.body.report.id;

    const msgA = await request(app)
      .post(`/api/reports/${idA}/messages`)
      .set(as("a"))
      .send({ body: "from A private" });
    expect(msgA.status).to.equal(201);
    const msgB = await request(app)
      .post(`/api/reports/${idB}/messages`)
      .set(as("b"))
      .send({ body: "from B private" });
    expect(msgB.status).to.equal(201);

    const note = await request(app)
      .post(`/api/dev/reports/${idA}/notes`)
      .set(as("dev"))
      .send({ body: "internal note only" });
    expect(note.status).to.equal(201);

    const merged = await request(app)
      .post(`/api/dev/reports/${idB}/merge`)
      .set(as("dev"))
      .send({ canonical_id: idA });
    expect(merged.status).to.equal(200);

    const patch = await request(app)
      .patch(`/api/dev/reports/${idA}`)
      .set(as("dev"))
      .send({
        status: "in_progress",
        priority: "urgent",
        assignee_id: users.dev,
        github_issue_url: "https://github.com/hei/stdhub/issues/186",
      });
    expect(patch.status).to.equal(200);

    const reply = await request(app)
      .post(`/api/dev/reports/${idA}/messages`)
      .set(as("dev"))
      .send({ body: "Staff answer for the group", include_linked: true });
    expect(reply.status).to.equal(201);

    const detailA = await request(app).get(`/api/reports/${idA}`).set(as("a"));
    const detailB = await request(app).get(`/api/reports/${idB}`).set(as("b"));
    const bodiesA = detailA.body.messages.map((m) => m.body);
    const bodiesB = detailB.body.messages.map((m) => m.body);
    expect(bodiesA).to.include("from A private");
    expect(bodiesA).to.include("Staff answer for the group");
    expect(bodiesA).to.not.include("from B private");
    expect(bodiesB).to.include("from B private");
    expect(bodiesB).to.include("Staff answer for the group");
    expect(bodiesB).to.not.include("from A private");
    expect(JSON.stringify(detailA.body)).to.not.include("internal note only");
    expect(JSON.stringify(detailB.body)).to.not.include("internal note only");
    expect(detailB.body.report.merged).to.equal(true);
    expect(detailB.body.report.status).to.equal("in_progress");
    expect(detailB.body.report.can_reply).to.equal(true);

    const devDetail = await request(app).get(`/api/dev/reports/${idA}`).set(as("dev"));
    expect(devDetail.body.messages.map((m) => m.body)).to.not.include("internal note only");
    expect(devDetail.body.notes.map((n) => n.body)).to.include("internal note only");

    const { rows: copied } = await db.query(
      "SELECT copied_from_id FROM report_messages WHERE report_id = $1 AND author_side = 'staff'",
      [idB],
    );
    expect(copied.some((row) => row.copied_from_id)).to.equal(true);

    const replyOnDuplicate = await request(app)
      .post(`/api/dev/reports/${idB}/messages`)
      .set(as("dev"))
      .send({ body: "Reply sent from duplicate page", include_linked: true });
    expect(replyOnDuplicate.status).to.equal(201);
    expect(replyOnDuplicate.body.message.report_id).to.equal(idA);

    const resolve = await request(app)
      .patch(`/api/dev/reports/${idA}`)
      .set(as("dev"))
      .send({ status: "resolved" });
    expect(resolve.status).to.equal(200);
    const closed = await request(app)
      .patch(`/api/dev/reports/${idA}`)
      .set(as("dev"))
      .send({ status: "closed", closed_reason: "resolved" });
    expect(closed.status).to.equal(200);

    const finalB = await request(app).get(`/api/reports/${idB}`).set(as("b"));
    expect(finalB.body.report.status).to.equal("closed");
    expect(finalB.body.report.can_reply).to.equal(false);
    expect(finalB.body.events.some((e) => e.type === "merged")).to.equal(true);
    expect(finalB.body.events.some((e) => e.type === "status_changed" && e.to_status === "closed")).to.equal(true);

    const { rows: notifications } = await db.query(
      "SELECT title, body, data, type FROM push_notifications WHERE user_id = $1 AND type = 'report_reply'",
      [users.b],
    );
    expect(notifications.length).to.be.greaterThan(0);
    for (const notification of notifications) {
      const data = JSON.parse(decrypt(notification.data));
      expect(data.body).to.not.include("Staff answer");
      expect(data.body).to.not.include("Report B body");
      expect(decrypt(notification.body)).to.not.include("Staff answer");
    }

    const badGithub = await request(app)
      .patch(`/api/dev/reports/${idA}`)
      .set(as("dev"))
      .send({ github_issue_url: "javascript:alert(1)" });
    expect(badGithub.status).to.equal(400);
  });

  it("rejects overloaded descriptions and rate-limits reporters", async () => {
    const tooLong = await request(app)
      .post("/api/reports")
      .set(as("c"))
      .send({ category: "other", description: "x".repeat(LIMITS.description + 1) });
    expect(tooLong.status).to.equal(400);

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post("/api/reports")
        .set(as("c"))
        .send({ category: "other", description: `Rate limit report ${i}` });
      expect(res.status).to.equal(201);
    }
    const blocked = await request(app)
      .post("/api/reports")
      .set(as("c"))
      .send({ category: "other", description: "One too many" });
    expect(blocked.status).to.equal(429);
  });

  it("exposes request ids through CORS", async () => {
    const res = await request(app).get("/api/health").set("Origin", process.env.CLIENT_URL);
    expect(res.headers["x-request-id"]).to.be.a("string");
    expect(res.headers["access-control-expose-headers"]).to.match(/X-Request-Id/i);
  });
});
