const chai = require("chai");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { encrypt, decrypt } = require("../services/crypto");
const { totp, currentStep } = require("../services/twoFactor");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

describe("STEP-UP — sensitive actions need a fresh code (#131)", function () {
  this.timeout(10000);
  let victimId;
  let suggestionId;
  let token;

  const send = (method, url, body, as = token) =>
    request(app)[method](url).set("Authorization", `Bearer ${as}`).send(body);
  const age = (value) =>
    db.query(`UPDATE sessions SET two_factor_at = ${value} WHERE id = $1`, [jwt.decode(token).sid]);
  const code = async (ref) => {
    const { rows } = await db.query(
      "UPDATE user_two_factor SET last_step = 0 WHERE user_id = (SELECT id FROM users WHERE ref = $1) RETURNING secret",
      [ref],
    );
    return totp(decrypt(rows[0].secret), currentStep());
  };

  beforeEach(async () => {
    await db.query("DELETE FROM users WHERE ref = 'STD99131'");
    victimId = await insertUser(db, { ref: "STD99131", nom: "Step", prenom: "Up", email: "step.up@example.com", pseudo: "stepup", role: "student" });
    const { rows } = await db.query(
      "INSERT INTO suggestions (titre, contenu, anonyme, anonymous_author) VALUES ('t131', 'c', TRUE, $1) RETURNING id",
      [encrypt(SEED_IDS.student)],
    );
    suggestionId = rows[0].id;
    token = (await loginAs("DEV001")).body.token;
  });
  afterEach(async () => {
    await db.query("DELETE FROM suggestions WHERE id = $1", [suggestionId]);
    await db.query("DELETE FROM users WHERE ref = 'STD99131'");
  });

  // In this order the account goes through every action, deletion last.
  const actions = () => [
    ["patch", `/api/admin/users/${victimId}/role-upgrade`],
    ["patch", `/api/admin/users/${victimId}/role`, { role: "student" }],
    ["patch", `/api/admin/users/${victimId}/email`, { email: "step.up2@example.com" }],
    ["patch", `/api/admin/users/${victimId}/suspension`, { suspended: true }],
    ["post", `/api/suggestions/${suggestionId}/author`, { reason: "test" }],
    ["delete", `/api/admin/users/${victimId}`],
  ];

  it("refuses every one without a code or with an old one, and changes nothing", async () => {
    for (const value of ["NULL", "NOW() - INTERVAL '5 minutes 1 second'"]) {
      await age(value);
      for (const [method, url, body] of actions()) {
        const res = await send(method, url, body);
        expect(res.status, `${method} ${url} ${value}`).to.equal(403);
        expect(res.body.code).to.equal("STEP_UP_REQUIRED");
      }
    }
    const { rows } = await db.query("SELECT role FROM users WHERE id = $1", [victimId]);
    expect(rows[0].role).to.equal("student");
  });

  it("allows every one with a recent code", async () => {
    await age("NOW() - INTERVAL '4 minutes'");
    for (const [method, url, body] of actions())
      expect((await send(method, url, body)).status, `${method} ${url}`).to.equal(200);
  });

  it("opens the window with a right code only, for this session only", async () => {
    const other = (await loginAs("DEV001")).body.token;
    await age("NULL");
    await db.query("UPDATE sessions SET two_factor_at = NULL WHERE id = $1", [jwt.decode(other).sid]);
    const url = `/api/admin/users/${victimId}/role-upgrade`;

    expect((await send("post", "/api/auth/2fa/step-up", { code: "AAAAA-AAAAA" })).status).to.equal(400);
    expect((await send("patch", url)).status).to.equal(403);
    expect((await send("post", "/api/auth/2fa/step-up", { code: await code("DEV001") })).status).to.equal(200);
    expect((await send("patch", url, {}, other)).body.code).to.equal("STEP_UP_REQUIRED");
    expect((await send("patch", url)).status).to.equal(200);
  });

  it("does not ask again right after a login with a code", async () => {
    token = (await loginAs("DEV001")).body.token;
    expect((await send("patch", `/api/admin/users/${victimId}/role-upgrade`)).status).to.equal(200);
  });

  it("still checks the role first", async () => {
    const student = (await loginAs("STD25001")).body.token;
    const res = await send("delete", `/api/admin/users/${victimId}`, undefined, student);
    expect(res.status).to.equal(403);
    expect(res.body.code).to.not.equal("STEP_UP_REQUIRED");
  });
});
