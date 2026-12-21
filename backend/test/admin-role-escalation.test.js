const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const { SEED_IDS, UNKNOWN_ID } = require("./helpers/ids");

const { expect } = chai;

const login = async (ref) => {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ ref, password: "password" });
  return res.body.token || "";
};

const patchRole = (token, id, role) =>
  request(app)
    .patch(`/api/admin/users/${id}/role`)
    .set("Authorization", `Bearer ${token}`)
    .send({ role });

describe("ADMIN — developer role can only be managed by a developer", () => {
  let adminToken;
  let devToken;

  before(async () => {
    [adminToken, devToken] = await Promise.all([
      login("ADMIN001"),
      login("DEV001"),
    ]);
  });

  it("forbids an admin from promoting themselves to developer", async () => {
    const res = await patchRole(adminToken, SEED_IDS.admin, "developer");
    expect(res.status).to.equal(403);
  });

  it("forbids an admin from promoting another user to developer", async () => {
    const res = await patchRole(adminToken, SEED_IDS.student, "developer");
    expect(res.status).to.equal(403);
  });

  it("forbids an admin from changing an existing developer", async () => {
    const res = await patchRole(adminToken, SEED_IDS.developer, "student");
    expect(res.status).to.equal(403);
  });

  it("still lets an admin manage non-developer roles", async () => {
    const res = await patchRole(adminToken, SEED_IDS.student, "bde");
    expect(res.status).to.equal(200);
    expect(res.body.role).to.equal("bde");

    const back = await patchRole(adminToken, SEED_IDS.student, "student");
    expect(back.status).to.equal(200);
    expect(back.body.role).to.equal("student");
  });

  it("still lets a developer manage roles", async () => {
    const res = await patchRole(devToken, SEED_IDS.student, "bde");
    expect(res.status).to.equal(200);
    expect(res.body.role).to.equal("bde");

    const back = await patchRole(devToken, SEED_IDS.student, "student");
    expect(back.status).to.equal(200);
    expect(back.body.role).to.equal("student");
  });

  it("still forbids a developer from changing their own role", async () => {
    const res = await patchRole(devToken, SEED_IDS.developer, "student");
    expect(res.status).to.equal(403);
  });

  it("forbids an admin from changing their own role", async () => {
    const res = await patchRole(adminToken, SEED_IDS.admin, "student");
    expect(res.status).to.equal(403);
  });

  it("forbids an admin from granting admin", async () => {
    const res = await patchRole(adminToken, SEED_IDS.student, "admin");
    expect(res.status).to.equal(403);
  });

  it("forbids even a developer from granting developer through the API", async () => {
    const res = await patchRole(devToken, SEED_IDS.student, "developer");
    expect(res.status).to.equal(403);
  });

  it("lets a developer pass the admin rule (the ref format then decides)", async () => {
    const res = await patchRole(devToken, SEED_IDS.teacher, "admin");
    expect(res.status).to.equal(400);
  });

  it("returns 400, not 500, when the role does not match the ref format", async () => {
    const res = await patchRole(adminToken, SEED_IDS.student, "teacher");
    expect(res.status).to.equal(400);
  });

  it("returns 404 for an unknown user", async () => {
    const res = await patchRole(adminToken, UNKNOWN_ID, "student");
    expect(res.status).to.equal(404);
  });
});
