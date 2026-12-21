const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const { SEED_IDS } = require("./helpers/ids");

const { expect } = chai;

const login = async (ref) => {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ ref, password: "password" });
  return res.body.token || "";
};

// Records every emit so the tests can check who an event was sent to.
const fakeIo = () => {
  const calls = [];
  const chain = (rooms) => ({
    to: (room) => chain([...rooms, room]),
    emit: (event, payload) => calls.push({ rooms, event, payload }),
  });
  return { calls, to: (room) => chain([room]), emit: (event, payload) => calls.push({ rooms: "ALL", event, payload }) };
};

describe("MESSAGES — reactions, deletions and registrations stay in their audience (#137)", () => {
  let adminToken;
  let studentToken;
  let privateId;
  let realIo;
  let io;

  before(async () => {
    [adminToken, studentToken] = await Promise.all([login("ADMIN001"), login("STD25001")]);
    // Private message between admin (1) and developer (4); the student is an outsider.
    const res = await request(app)
      .post("/api/messages")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ content: "conversation privee #137", receiver_id: SEED_IDS.developer, is_global: false });
    privateId = res.body.id;
    realIo = app.get("io");
  });

  beforeEach(() => {
    io = fakeIo();
    app.set("io", io);
  });

  after(() => app.set("io", realIo));

  it("refuses a reaction on a private message of another conversation", async () => {
    const res = await request(app)
      .post(`/api/messages/${privateId}/reactions`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({ emoji: "👍" });
    expect(res.status).to.equal(404);
    expect(io.calls).to.be.empty;
  });

  it("sends a private reaction only to the two members", async () => {
    const res = await request(app)
      .post(`/api/messages/${privateId}/reactions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ emoji: "👍" });
    expect(res.status).to.equal(200);
    expect(io.calls).to.have.length(1);
    expect(io.calls[0].event).to.equal("message:reaction");
    expect(io.calls[0].rooms).to.have.members([`user:${SEED_IDS.admin}`, `user:${SEED_IDS.developer}`]);
  });

  it("sends a global reaction to the global chat room, not to every socket", async () => {
    const msg = await request(app)
      .post("/api/messages")
      .set("Authorization", `Bearer ${studentToken}`)
      .send({ content: "message global #137", is_global: true });
    io = fakeIo();
    app.set("io", io);

    const res = await request(app)
      .post(`/api/messages/${msg.body.id}/reactions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ emoji: "🔥" });
    expect(res.status).to.equal(200);
    expect(io.calls[0].rooms).to.deep.equal(["global-chat"]);
  });

  it("sends a private deletion only to the two members", async () => {
    const res = await request(app)
      .delete(`/api/messages/${privateId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).to.equal(200);
    expect(io.calls).to.have.length(1);
    expect(io.calls[0].event).to.equal("message:deleted");
    expect(io.calls[0].rooms).to.have.members([`user:${SEED_IDS.admin}`, `user:${SEED_IDS.developer}`]);
  });

  it("sends user:registered (email, full name) only to the admin room", async () => {
    const suffix = String(Date.now()).slice(-6);
    const res = await request(app)
      .post("/api/auth/register")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        ref: `STD${suffix}`,
        nom: "Idor",
        prenom: "Test",
        email: `hei.idor${suffix}@gmail.com`,
        pseudo: `idor${suffix}`,
        password: "password123",
        role: "student",
      });
    expect(res.status).to.equal(201);
    const registered = io.calls.filter((c) => c.event === "user:registered");
    expect(registered).to.have.length(1);
    expect(registered[0].rooms).to.deep.equal(["user-admins"]);
  });
});
