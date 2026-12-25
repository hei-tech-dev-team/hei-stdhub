const { expect } = require("chai");
const request = require("supertest");
const cloudinary = require("cloudinary").v2;
const app = require("../server");
const { loginAs } = require("./helpers/login");

describe("DEV DASHBOARD (#185)", () => {
  const realFetch = global.fetch;
  const realError = console.error;
  const get = (token) => request(app).get("/api/dev/status").set("Authorization", `Bearer ${token}`);
  let dev;

  before(async () => {
    dev = (await loginAs("DEV001")).body.token;
  });
  afterEach(() => {
    global.fetch = realFetch;
    console.error = realError;
    delete process.env.NEON_API_KEY;
    delete process.env.NEON_PROJECT_ID;
  });

  it("is for developers only", async () => {
    expect((await request(app).get("/api/dev/status")).status).to.equal(401);
    expect((await get((await loginAs("ADMIN001")).body.token)).status).to.equal(403);
  });

  it("gives the state of the API and the database, and says what is not configured", async () => {
    const { body, status } = await get(dev);
    expect(status).to.equal(200);
    expect(body.api.version).to.equal(require("../package.json").version);
    expect(body.database.state).to.equal("ok");
    expect(body.activity.members).to.be.at.least(4);
    expect(body.activity.active_day).to.be.at.least(1);
    expect(body.activity.database_bytes).to.be.above(1e6);
    expect(body.neon).to.deep.equal({ state: "off" });
    if (!cloudinary.config().api_secret) expect(body.cloudinary).to.deep.equal({ state: "off" });
  });

  it("keeps answering when Neon does not, without leaking the key", async () => {
    process.env.NEON_API_KEY = "test-key";
    process.env.NEON_PROJECT_ID = "test-project";
    global.fetch = async () => new Response(JSON.stringify({ project: { compute_time_seconds: 50 * 3600, data_transfer_bytes: 1e9 } }));
    const { body } = await get(dev);
    expect(body.neon).to.include({ state: "ok", compute: 50, transfer: 20 });

    console.error = () => {};
    global.fetch = async () => new Response("{}", { status: 500 });
    const failed = await get(dev);
    expect(failed.status).to.equal(200);
    expect(failed.body.neon).to.deep.equal({ state: "error" });
    expect(failed.text).to.not.include("test-key");
  });
});
