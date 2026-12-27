const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { encrypt, decrypt } = require("../services/crypto");
const { UNKNOWN_ID } = require("./helpers/ids");
const { loginAs } = require("./helpers/login");

describe("MODERATION BY DEVELOPERS (#185)", function () {
  this.timeout(10000);
  const ids = {};
  let dev;
  const call = (method, path, body, token = dev) =>
    request(app)[method](`/api/dev/moderation${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const exists = async (table, id) => (await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rows.length === 1;

  before(async () => {
    dev = (await loginAs("DEV001")).body.token;
    const insert = async (sql, values) => (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
    ids.post = await insert("INSERT INTO posts (author_id, type, content) VALUES ($1, 'post', 'contenu modéré')", [SEED_IDS.student]);
    await db.query(
      "INSERT INTO post_attachments (post_id, kind, url, storage_key, file_name, mime_type, size_bytes) VALUES ($1, 'image', 'https://res.cloudinary.com/x/a.png', 'a', 'a.png', 'image/png', 1)",
      [ids.post],
    );
    ids.global = await insert("INSERT INTO messages (sender_id, content, is_global) VALUES ($1, $2, TRUE)", [SEED_IDS.student, encrypt("message public")]);
    ids.private = await insert("INSERT INTO messages (sender_id, receiver_id, content) VALUES ($1, $2, $3)", [SEED_IDS.student, SEED_IDS.teacher, encrypt("message privé")]);
  });
  after(async () => {
    await db.query("DELETE FROM posts WHERE id = $1", [ids.post]);
    await db.query("DELETE FROM messages WHERE id = ANY($1)", [[ids.global, ids.private]]);
  });

  it("is for developers only", async () => {
    const admin = (await loginAs("ADMIN001")).body.token;
    for (const [method, path] of [["get", "/post"], ["post", `/post/${ids.post}/remove`]]) {
      expect((await request(app)[method](`/api/dev/moderation${path}`)).status).to.equal(401);
      expect((await call(method, path, { reason: "test" }, admin)).status).to.equal(403);
    }
  });

  it("lists posts and global messages, page by page, never private messages", async () => {
    const posts = (await call("get", "/post")).body;
    expect(posts.items[0]).to.include({ id: ids.post, content: "contenu modéré", author_ref: "STD25001" });
    expect(posts.items[0].attachments).to.deep.equal([{ url: "https://res.cloudinary.com/x/a.png", filename: "a.png" }]);
    const { items } = (await call("get", "/message?limit=50")).body;
    expect(items.find((m) => m.id === ids.global).content).to.equal("message public");
    expect(items.some((m) => m.id === ids.private)).to.equal(false);
    const next = (await call("get", `/message?limit=1&before=${ids.global}`)).body;
    expect(next.items.every((m) => m.id < ids.global)).to.equal(true);
    expect((await call("get", "/support")).status).to.equal(400);
  });

  it("needs a reason, and refuses a private or unknown message", async () => {
    expect((await call("post", `/post/${ids.post}/remove`, {})).body.error).to.equal("Motif requis.");
    expect((await call("post", `/message/${ids.private}/remove`, { reason: "test" })).status).to.equal(404);
    expect((await call("post", `/message/${UNKNOWN_ID}/remove`, { reason: "test" })).status).to.equal(404);
    expect(await exists("messages", ids.private)).to.equal(true);
  });

  it("removes the content once and records who, what and why", async () => {
    for (const [kind, id] of [["post", ids.post], ["message", ids.global]]) {
      expect((await call("post", `/${kind}/${id}/remove`, { reason: "Insultes" })).status).to.equal(200);
      expect((await call("post", `/${kind}/${id}/remove`, { reason: "Insultes" })).status).to.equal(404);
      const { rows } = await db.query("SELECT actor_id, details FROM admin_audit_log WHERE action = $1 AND target_id = $2", [`moderation.${kind}.remove`, id]);
      expect(rows).to.have.length(1);
      expect(rows[0].actor_id).to.equal(SEED_IDS.developer);
      expect(JSON.parse(decrypt(rows[0].details))).to.deep.equal({ reason: "Insultes", author: "STD25001" });
    }
    expect(await exists("messages", ids.global)).to.equal(false);
    const student = (await loginAs("STD25001")).body.token;
    expect((await request(app).get(`/api/posts/${ids.post}`).set("Authorization", `Bearer ${student}`)).status).to.equal(404);
  });
});
