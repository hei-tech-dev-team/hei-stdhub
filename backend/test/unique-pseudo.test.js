const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

describe("UNIQUE PSEUDO, WHATEVER THE CASE (#182)", function () {
  this.timeout(15000);
  const pseudoOf = async (id) => (await db.query("SELECT pseudo FROM users WHERE id = $1", [id])).rows[0].pseudo;

  it("refuses another member's pseudo in another case, and lets a member change the case of their own", async () => {
    const token = (await loginAs("STD25001")).body.token;
    const mine = await pseudoOf(SEED_IDS.student);
    const rename = (pseudo) =>
      request(app).patch("/api/auth/profile").set("Authorization", `Bearer ${token}`).send({ pseudo });
    try {
      expect((await rename((await pseudoOf(SEED_IDS.teacher)).toLowerCase())).status).to.equal(409);
      expect(await pseudoOf(SEED_IDS.student)).to.equal(mine);
      expect((await rename(mine.toUpperCase())).status).to.equal(200);
    } finally {
      await db.query("UPDATE users SET pseudo = $1 WHERE id = $2", [mine, SEED_IDS.student]);
    }
  });
});
