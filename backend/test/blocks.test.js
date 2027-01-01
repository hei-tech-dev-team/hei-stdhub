const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { UNKNOWN_ID } = require("./helpers/ids");
const { loginAs } = require("./helpers/login");

describe("BLOCKING A MEMBER (#161)", function () {
  this.timeout(15000);
  const { student, teacher } = SEED_IDS;
  const tokens = {};
  const call = (method, path, token, body) =>
    request(app)[method](`/api${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const send = (token, to) => call("post", "/messages", token, { content: "bloc-test", receiver_id: to });
  const ping = (token, to) => call("post", "/pings", token, { receiver_id: to });
  const clean = async () => {
    await db.query("DELETE FROM user_blocks");
    await db.query("DELETE FROM pings WHERE sender_id = ANY($1) AND receiver_id = ANY($1)", [[student, teacher]]);
  };

  before(async () => {
    await clean();
    tokens.student = (await loginAs("STD25001")).body.token;
    tokens.teacher = (await loginAs("PROF001")).body.token;
  });
  after(clean);

  it("refuses oneself, an unknown member and a signed-out caller", async () => {
    expect((await call("put", `/messages/blocks/${student}`, tokens.student)).status).to.equal(400);
    expect((await call("put", `/messages/blocks/${UNKNOWN_ID}`, tokens.student)).status).to.equal(404);
    expect((await request(app).put(`/api/messages/blocks/${teacher}`)).status).to.equal(401);
  });

  it("stops private messages and pings both ways, and nothing else", async () => {
    for (let i = 0; i < 2; i++) expect((await call("put", `/messages/blocks/${teacher}`, tokens.student)).body).to.deep.equal({ blocked: true });

    for (const act of [send, ping]) {
      const fromBlocked = await act(tokens.teacher, student);
      expect(fromBlocked.status).to.equal(403);
      expect(fromBlocked.body.error).to.not.match(/bloqu/i);
      const fromBlocker = await act(tokens.student, teacher);
      expect(fromBlocker.status).to.equal(403);
      expect(fromBlocker.body.error).to.match(/Débloquez/);
    }
    expect((await send(tokens.teacher, SEED_IDS.admin)).status).to.equal(201);
    expect((await call("post", "/messages", tokens.teacher, { content: "bloc-test", is_global: true })).status).to.equal(201);
    expect((await call("get", `/messages/private/${student}`, tokens.teacher)).status).to.equal(200);
  });

  it("refuses reactions on their private messages, not on global ones", async () => {
    const newMessage = async (extra) =>
      (await db.query("INSERT INTO messages (content, sender_id, receiver_id, is_global) VALUES ('x', $1, $2, $3) RETURNING id",
        [student, ...extra])).rows[0].id;
    const react = (id, emoji) => call("post", `/messages/${id}/reactions`, tokens.teacher, { emoji });
    const privateId = await newMessage([teacher, false]);
    const globalId = await newMessage([null, true]);
    try {
      expect((await react(privateId, "👍")).status).to.equal(403);
      expect((await react(globalId, "❤️")).status).to.equal(200);
      expect((await react(globalId, "idiot")).status).to.equal(400);
    } finally {
      await db.query("DELETE FROM messages WHERE id = ANY($1::uuid[])", [[privateId, globalId]]);
    }
  });

  it("tells only the member who blocked", async () => {
    expect((await call("get", "/auth/user/PROF001", tokens.student)).body.blocked).to.equal(true);
    expect((await call("get", "/auth/user/STD25001", tokens.teacher)).body.blocked).to.equal(false);
  });

  it("only the member who blocked can undo it", async () => {
    await call("delete", `/messages/blocks/${student}`, tokens.teacher);
    expect((await send(tokens.teacher, student)).status).to.equal(403);
    expect((await call("delete", `/messages/blocks/${teacher}`, tokens.student)).body).to.deep.equal({ blocked: false });
    expect((await send(tokens.teacher, student)).status).to.equal(201);
    expect((await ping(tokens.teacher, student)).status).to.equal(201);
  });
});
