const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

describe("OLDER PRIVATE MESSAGES (#349)", function () {
  this.timeout(15000);
  const ids = [];
  after(() => db.query("DELETE FROM messages WHERE id = ANY($1::uuid[])", [ids]));

  it("returns the page before a message from newest to oldest, like the global chat", async () => {
    const token = (await loginAs("STD25001")).body.token;
    for (const content of ["m1", "m2", "m3", "m4"]) {
      const res = await request(app).post("/api/messages").set("Authorization", `Bearer ${token}`)
        .send({ content, receiver_id: SEED_IDS.teacher });
      ids.push(res.body.id);
    }
    const { body } = await request(app)
      .get(`/api/messages/private/${SEED_IDS.teacher}?limit=2&before=${ids[3]}`)
      .set("Authorization", `Bearer ${token}`);
    expect(body.map((m) => m.content)).to.deep.equal(["m3", "m2"]);
  });
});
