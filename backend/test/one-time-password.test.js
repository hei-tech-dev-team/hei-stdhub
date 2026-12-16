const chai = require("chai");
const request = require("supertest");
const app = require("../server");

const { expect } = chai;

describe("AUTH — admin-created accounts get a one-time password (#128)", () => {
  const suffix = String(Date.now()).slice(-6);
  const ref = `STD${suffix}`;
  let adminToken;
  let temporaryPassword;
  let userToken;

  before(async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ ref: "ADMIN001", password: "password" });
    adminToken = res.body.token;
  });

  it("generates the password server-side and ignores one sent by the client", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        ref,
        nom: "Otp",
        prenom: "Test",
        email: `hei.otp${suffix}@gmail.com`,
        pseudo: `otp${suffix}`,
        password: "STDnew_UserPass",
        role: "student",
      });
    expect(res.status).to.equal(201);
    expect(res.body).to.not.have.property("token");
    temporaryPassword = res.body.temporary_password;
    expect(temporaryPassword).to.be.a("string").with.length.of.at.least(16);

    const withClientPassword = await request(app)
      .post("/api/auth/login")
      .send({ ref, password: "STDnew_UserPass" });
    expect(withClientPassword.status).to.equal(401);
  });

  it("flags the login and blocks every route but /me and the password change", async () => {
    const login = await request(app).post("/api/auth/login").send({ ref, password: temporaryPassword });
    expect(login.status).to.equal(200);
    expect(login.body.must_change_password).to.equal(true);
    userToken = login.body.token;

    const blocked = await request(app)
      .get("/api/messages/global")
      .set("Authorization", `Bearer ${userToken}`);
    expect(blocked.status).to.equal(403);
    expect(blocked.body.code).to.equal("PASSWORD_CHANGE_REQUIRED");

    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${userToken}`);
    expect(me.status).to.equal(200);
  });

  it("refuses to keep the same password", async () => {
    const res = await request(app)
      .patch("/api/auth/password")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ current: temporaryPassword, newPassword: temporaryPassword });
    expect(res.status).to.equal(400);
  });

  it("unlocks the account once the password is changed", async () => {
    const res = await request(app)
      .patch("/api/auth/password")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ current: temporaryPassword, newPassword: "a-new-password-128" });
    expect(res.status).to.equal(200);

    const ok = await request(app)
      .get("/api/messages/global")
      .set("Authorization", `Bearer ${res.body.token}`);
    expect(ok.status).to.equal(200);

    const login = await request(app).post("/api/auth/login").send({ ref, password: "a-new-password-128" });
    expect(login.body.must_change_password).to.equal(false);
  });
});
