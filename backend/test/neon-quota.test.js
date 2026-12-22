const { expect } = require("chai");
const db = require("../db");
const { decrypt } = require("../services/crypto");
const { checkNeonQuota } = require("../services/neonQuotaJob");

describe("NEON — monthly quota alert (#144)", () => {
  const realFetch = global.fetch;
  const realError = console.error;
  const realWarn = console.warn;
  let errors;

  const neonAnswers = (project, status = 200) => {
    global.fetch = async () => new Response(JSON.stringify({ project }), { status });
  };
  const alerts = async () =>
    (await db.query(
      `SELECT n.body, u.role FROM push_notifications n JOIN users u ON u.id = n.user_id WHERE n.type = 'quota'`,
    )).rows;

  beforeEach(() => {
    process.env.NEON_API_KEY = "test-key";
    process.env.NEON_PROJECT_ID = "test-project";
    errors = [];
    console.error = (...args) => errors.push(args.join(" "));
    console.warn = () => {};
  });

  afterEach(async () => {
    global.fetch = realFetch;
    console.error = realError;
    console.warn = realWarn;
    delete process.env.NEON_API_KEY;
    delete process.env.NEON_PROJECT_ID;
    await db.query("DELETE FROM push_notifications WHERE type = 'quota'");
  });

  it("stays silent below 80%", async () => {
    neonAnswers({ compute_time_seconds: 79 * 3600, data_transfer_bytes: 3.9e9 });
    await checkNeonQuota();
    expect(await alerts()).to.have.length(0);
    expect(errors).to.deep.equal([]);
  });

  it("notifies every admin, and only admins, from 80% of compute", async () => {
    neonAnswers({ compute_time_seconds: 80 * 3600, data_transfer_bytes: 0 });
    await checkNeonQuota();
    const sent = await alerts();
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin'");
    expect(sent).to.have.length(rows[0].n).and.not.have.length(0);
    expect(sent.every((a) => a.role === "admin")).to.equal(true);
    expect(decrypt(sent[0].body)).to.include("calcul 80 %");
  });

  it("notifies from 80% of transfer too", async () => {
    neonAnswers({ compute_time_seconds: 0, data_transfer_bytes: 4e9 });
    await checkNeonQuota();
    expect(await alerts()).to.not.have.length(0);
  });

  it("logs a failed or unusable check instead of passing for a low usage", async () => {
    neonAnswers({}, 401);
    await checkNeonQuota();
    neonAnswers({});
    await checkNeonQuota();
    expect(errors).to.have.length(2);
    expect(errors.join()).to.not.include("test-key");
  });

  it("does nothing without a key", async () => {
    delete process.env.NEON_API_KEY;
    global.fetch = () => { throw new Error("must not be called"); };
    await checkNeonQuota();
    expect(errors).to.deep.equal([]);
  });
});
