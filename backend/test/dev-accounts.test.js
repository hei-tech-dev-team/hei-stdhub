const chai = require("chai");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const path = require("node:path");
const { execFile } = require("node:child_process");

const app = require("../server");
const db = require("../db");
const { insertUser, SEED_IDS } = require("../db/seed.dev");
const { decrypt } = require("../services/crypto");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

const rejection = (promise) => promise.then(() => null, (err) => err);

describe("DEVELOPER ACCOUNTS (#131)", function () {
  this.timeout(20000);
  const REFS = ["DEV901", "DEV902", "ADMIN901"];
  const clean = () => db.query("DELETE FROM users WHERE ref = ANY($1)", [REFS]);
  beforeEach(clean);
  after(clean);

  const create = (role, ref, env = {}) =>
    new Promise((resolve) => {
      const child = execFile(
        process.execPath,
        [path.join(__dirname, "../scripts/create-admin.js"), "--role", role, "--ref", ref, "--nom", "Cli", "--prenom", "Test",
          "--email", `${ref.toLowerCase()}@example.com`, "--pseudo", `cli_${ref}`],
        { env: { ...process.env, ...env } },
        (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }),
      );
      child.stdin.end("a-long-password-131");
    });

  it("creates a developer who has no privilege before their second factor, and tells the others", async () => {
    const res = await create("developer", "DEV901");
    expect(res.stdout, res.stderr).to.include("Developer DEV901 created");
    const login = await request(app).post("/api/auth/login").send({ ref: "DEV901", password: "a-long-password-131" });
    const list = await request(app).get("/api/admin/users").set("Authorization", `Bearer ${login.body.token}`);
    expect(list.body.code).to.equal("TWO_FACTOR_REQUIRED");

    const { rows } = await db.query(
      "SELECT body FROM push_notifications WHERE user_id = $1 AND type = 'security' ORDER BY created_at DESC LIMIT 1",
      [SEED_IDS.admin],
    );
    expect(decrypt(rows[0].body)).to.include("DEV901");
    const audit = await db.query("SELECT 1 FROM admin_audit_log WHERE action = 'user.create_privileged' AND target_id = $1", [login.body.user.id]);
    expect(audit.rowCount).to.equal(1);
  });

  it("stops at the cap, which does not limit admins", async () => {
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'developer'");
    const MAX_DEV_ACCOUNTS = String(rows[0].n);
    const refused = await create("developer", "DEV902", { MAX_DEV_ACCOUNTS });
    expect(refused.code).to.equal(1);
    expect(refused.stderr).to.include("MAX_DEV_ACCOUNTS");
    expect((await create("admin", "ADMIN901", { MAX_DEV_ACCOUNTS })).code).to.equal(0);
  });

  it("refuses a reference of another role", async () => {
    expect((await create("developer", "ADMIN901")).stderr).to.include("DEV001");
    expect((await create("admin", "DEV901")).stderr).to.include("ADMIN002");
  });

  describe("sessions", () => {
    const signIn = async (ref) => {
      const res = await loginAs(ref);
      const cookie = res.headers["set-cookie"].find((c) => c.startsWith("hei_refresh=")).split(";")[0];
      const sid = jwt.decode(res.body.token).sid;
      const refresh = () => request(app).post("/api/auth/refresh").set("Cookie", cookie).set("X-CSRF-Token", res.body.csrf_token);
      return { sid, refresh };
    };
    const hours = async (sid) =>
      (await db.query("SELECT EXTRACT(EPOCH FROM expires_at - created_at)::int / 3600 AS h FROM sessions WHERE id = $1", [sid])).rows[0].h;
    const idle = (sid, minutes) =>
      db.query("UPDATE sessions SET last_used_at = NOW() - $2 * INTERVAL '1 minute' WHERE id = $1", [sid, minutes]);

    it("last 8 hours for a developer, 30 days for the others", async () => {
      expect(await hours((await signIn("DEV001")).sid)).to.equal(8);
      expect(await hours((await signIn("ADMIN001")).sid)).to.equal(720);
    });

    it("end after 30 idle minutes for a developer only", async () => {
      const active = await signIn("DEV001");
      await idle(active.sid, 29);
      expect((await active.refresh()).status).to.equal(200);

      const away = await signIn("DEV001");
      await idle(away.sid, 31);
      expect((await away.refresh()).status).to.equal(401);

      const admin = await signIn("ADMIN001");
      await idle(admin.sid, 31);
      expect((await admin.refresh()).status).to.equal(200);
    });
  });

  describe("audit log", () => {
    it("cannot be changed or emptied", async () => {
      for (const sql of ["UPDATE admin_audit_log SET action = 'x'", "DELETE FROM admin_audit_log", "TRUNCATE admin_audit_log"])
        expect((await rejection(db.query(sql)))?.message, sql).to.include("append-only");
    });

    it("keeps the actor once their account is deleted", async () => {
      const id = await insertUser(db, { ref: "ADMIN901", nom: "A", prenom: "B", email: "gone131@example.com", pseudo: "gone131", role: "admin" });
      await db.query("INSERT INTO admin_audit_log (actor_id, action) VALUES ($1, 'test.131')", [id]);
      await clean();
      const { rowCount } = await db.query("SELECT 1 FROM admin_audit_log WHERE actor_id = $1", [id]);
      expect(rowCount).to.equal(1);
    });

    it("records every change a developer asks for, not their reads", async () => {
      const { token } = (await loginAs("DEV001")).body;
      const as = (method, url) => request(app)[method](url).set("Authorization", `Bearer ${token}`);
      const before = new Date();
      await as("get", "/api/admin/stats");
      await as("patch", `/api/admin/users/${SEED_IDS.developer}/role?x=1`).send({ role: "student" });
      await new Promise((r) => setTimeout(r, 150));
      const { rows } = await db.query(
        "SELECT details FROM admin_audit_log WHERE action = 'dev.request' AND actor_id = $1 AND created_at >= $2",
        [SEED_IDS.developer, before],
      );
      expect(rows.map((r) => JSON.parse(decrypt(r.details)))).to.deep.equal([
        { method: "PATCH", path: `/api/admin/users/${SEED_IDS.developer}/role`, status: 403 },
      ]);
    });
  });
});
