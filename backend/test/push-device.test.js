const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("../db/seed.dev");
const { lookup } = require("../services/crypto");
const { loginAs } = require("./helpers/login");

describe("PUSH ON A SHARED BROWSER (#204)", function () {
  this.timeout(15000);
  const endpoint = `https://example.com/push/shared-${Date.now()}`;
  const owners = async () =>
    (await db.query("SELECT user_id FROM push_subscriptions WHERE endpoint_lookup = $1", [lookup(endpoint)]))
      .rows.map((row) => row.user_id);
  const call = (path, token, body) =>
    request(app).post(`/api${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const subscribe = (token) =>
    call("/push/subscribe", token, { subscription: { endpoint, keys: { auth: "a", p256dh: "p" } } });

  after(() => db.query("DELETE FROM push_subscriptions WHERE endpoint_lookup = $1", [lookup(endpoint)]));

  it("moves the browser to the member who signs in, and logout-all forgets it", async () => {
    const student = (await loginAs("STD25001")).body.token;
    const teacher = (await loginAs("PROF001")).body.token;
    await subscribe(student);
    expect(await owners()).to.deep.equal([SEED_IDS.student]);
    await subscribe(teacher);
    await subscribe(teacher);
    expect(await owners()).to.deep.equal([SEED_IDS.teacher]);
    expect((await call("/auth/logout-all", teacher)).status).to.equal(204);
    expect(await owners()).to.deep.equal([]);
  });
});
