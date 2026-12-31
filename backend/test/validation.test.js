const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const { collectRoutes } = require("./helpers/appRoutes");
const { UNKNOWN_ID } = require("./helpers/ids");
const { loginAs } = require("./helpers/login");

// Routes that write without reading a JSON body.
const NO_BODY = new Set([
  "POST /api/auth/refresh",
  "POST /api/auth/logout",
  "POST /api/auth/logout-all",
  "PATCH /api/auth/avatar",
  "PATCH /api/admin/users/:id/role-upgrade",
  "PATCH /api/messages/:id/seen",
  "POST /api/messages/upload",
  "PUT /api/messages/blocks/:userId",
  "POST /api/reports/attachments",
  "PATCH /api/pings/:id/accept",
  "PATCH /api/pings/:id/refuse",
  "POST /api/suggestions/confirm",
  "POST /api/account/deletion/cancel",
]);

describe("VALIDATION — every request is checked by a schema (#140)", () => {
  const tokens = {};
  const as = (who, method, url) => request(app)[method](url).set("Authorization", `Bearer ${tokens[who]}`);

  before(async () => {
    for (const [who, ref] of [["admin", "ADMIN001"], ["teacher", "PROF001"]]) {
      const res = await loginAs(ref);
      tokens[who] = res.body.token;
    }
  });

  it("every route that writes declares a body schema", () => {
    const missing = collectRoutes(app)
      .filter((r) => ["POST", "PUT", "PATCH"].includes(r.method))
      .filter((r) => !r.handlers.some((h) => h.validates?.includes("body")))
      .map((r) => `${r.method} ${r.path}`);
    expect(new Set(missing)).to.deep.equal(NO_BODY);
  });

  it("every id in a path is checked", async () => {
    const paths = collectRoutes(app).filter((r) => /:(id|userId|contactId)\b/.test(r.path));
    expect(paths).to.not.have.length(0);
    for (const { method, path } of paths) {
      const res = await as("admin", method.toLowerCase(), path.replace(/:(id|userId|contactId)\b/, "42"));
      expect(res.status, `${method} ${path}`).to.equal(400);
      expect(res.body.error).to.equal("Identifiant invalide.");
    }
  });

  // Each of these used to reach the database or crash the handler (500).
  const refused = [
    ["admin", "post", "/api/pings", { receiver_id: "42" }],
    ["admin", "get", "/api/admin/users?role=pirate"],
    ["admin", "get", "/api/messages/search?q=a&q=b"],
    ["admin", "patch", `/api/admin/users/${UNKNOWN_ID}/ues`, { ues: [{}] }],
    ["admin", "patch", `/api/admin/users/${UNKNOWN_ID}/email`, { email: ["a@b.c"] }],
    ["admin", "patch", `/api/admin/users/${UNKNOWN_ID}/email`, { email: "pas un email@" }],
    ["teacher", "post", "/api/posts", { content: { a: 1 } }],
    ["teacher", "post", "/api/posts", { content: "nul\0" }],
    ["teacher", "post", "/api/suggestions", { titre: 1, contenu: 2 }],
    ["teacher", "post", "/api/supports", { ue: "U".repeat(31), label: "l", url: "https://a.b" }],
    ["teacher", "patch", "/api/auth/password", { current: "password", newPassword: 123456 }],
    ["teacher", "post", "/api/push/subscribe", { subscription: { endpoint: 1 } }],
    ["teacher", "post", "/api/messages", [1, 2]],
    ["nobody", "post", "/api/auth/login", { ref: { a: 1 }, password: "x" }],
    ["nobody", "post", "/api/auth/login"],
    ["nobody", "post", "/api/auth/forgot-password", { email: ["a"] }],
    ["nobody", "post", "/api/auth/forgot-password/verify-code", { email: "a@b.c", code: 123456 }],
    ["nobody", "post", "/api/auth/verify-invite", { code: {} }],
  ];
  for (const [who, method, url, body] of refused) {
    it(`400 { error } — ${method.toUpperCase()} ${url} ${JSON.stringify(body) ?? "(no body)"}`.slice(0, 120), async () => {
      const res = await as(who, method, url).send(body);
      expect(res.status).to.equal(400);
      expect(res.body).to.have.all.keys("error");
      expect(res.body.error).to.be.a("string").and.not.be.empty;
    });
  }

  it("names the field and its limit when a text is too long", async () => {
    const res = await as("teacher", "post", "/api/suggestions").send({ titre: "t".repeat(256), contenu: "c" });
    expect(res.body.error).to.equal("Le champ titre est trop long (255 caractères max).");
  });

  it("falls back to safe bounds for an unusable page size", async () => {
    for (const query of ["limit=-5&offset=-1", "limit=abc", "limit=", "limit=9999999"]) {
      const res = await as("admin", "get", `/api/admin/users?${query}`);
      expect(res.status, query).to.equal(200);
      expect(res.body.limit).to.be.within(1, 200);
    }
    expect((await as("admin", "get", "/api/messages/contacts?limit=-5")).status).to.equal(200);
  });

  it("filters members on several roles", async () => {
    const res = await as("admin", "get", "/api/admin/users?role=admin,teacher");
    expect(res.status).to.equal(200);
    expect(new Set(res.body.users.map((u) => u.role))).to.deep.equal(new Set(["admin", "teacher"]));
  });

  it("refuses a password under 6 characters at registration", async () => {
    const res = await request(app).post("/api/auth/register").send({
      ref: "STD99123", nom: "A", prenom: "B", email: "hei.a@gmail.com", pseudo: "court", password: "12345", inviteCode: "X",
    });
    expect(res.status).to.equal(400);
    expect(res.body.error).to.equal("Minimum 6 caractères.");
  });
});
