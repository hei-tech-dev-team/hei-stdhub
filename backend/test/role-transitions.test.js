const chai = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { insertUser } = require("../db/seed.dev");
const { loginAs } = require("./helpers/login");

const { expect } = chai;

// Every actor × current role × new role (#132): what the product allows, written by hand.
const ROLES = ["student", "bde", "teacher", "admin", "developer"];
const REFS = { student: "STD97001", bde: "STD97002", teacher: "PROF971", admin: "ADMIN971", developer: "DEV971" };
const ACTORS = { student: "STD97003", bde: "STD97004", teacher: "PROF972", admin: "ADMIN972", developer: "DEV972" };
// A reference (STD, PROF, ADMIN, DEV) never changes, so a role stays within its own.
const sameReference = (a, b) => a === b || (["student", "bde"].includes(a) && ["student", "bde"].includes(b));

const expectedStatus = (actor, from, to) => {
  if (!["admin", "developer"].includes(actor)) return 403;
  if (to === "developer") return 403;
  if (actor === "admin" && [from, to].some((r) => ["admin", "developer"].includes(r))) return 403;
  return sameReference(from, to) ? 200 : 400;
};

describe("ROLE TRANSITIONS (#132)", function () {
  this.timeout(20000);
  const ids = {};
  const actors = {};
  const clean = () => db.query("DELETE FROM users WHERE ref = ANY($1)", [[...Object.values(REFS), ...Object.values(ACTORS)]]);
  const create = (ref, role) =>
    insertUser(db, { ref, nom: "Role", prenom: "Test", email: `${ref.toLowerCase()}@example.com`, pseudo: `role_${ref}`, role });
  const change = (actor, id, role) =>
    request(app).patch(`/api/admin/users/${id}/role`).set("Authorization", `Bearer ${actors[actor].token}`).send({ role });
  const roleOf = async (id) => (await db.query("SELECT role FROM users WHERE id = $1", [id])).rows[0].role;

  before(async () => {
    await clean();
    for (const role of ROLES) {
      ids[role] = await create(REFS[role], role);
      const id = await create(ACTORS[role], role);
      actors[role] = { id, token: (await loginAs(ACTORS[role])).body.token };
    }
  });
  after(clean);

  for (const actor of ROLES) {
    it(`${actor}: every transition is allowed or refused as expected`, async () => {
      for (const from of ROLES)
        for (const to of ROLES) {
          const expected = expectedStatus(actor, from, to);
          const res = await change(actor, ids[from], to);
          expect(res.status, `${from} -> ${to}`).to.equal(expected);
          expect(await roleOf(ids[from]), `${from} -> ${to}`).to.equal(expected === 200 ? to : from);
          await db.query("UPDATE users SET role = $1 WHERE id = $2", [from, ids[from]]);
        }
    });

    it(`${actor}: cannot change their own role`, async () => {
      for (const to of ROLES) expect((await change(actor, actors[actor].id, to)).status, to).to.equal(403);
      expect(await roleOf(actors[actor].id)).to.equal(actor);
    });
  }

  it("role-upgrade only turns a student into bde, for an admin or a developer", async () => {
    for (const actor of ROLES)
      for (const from of ROLES) {
        const allowed = ["admin", "developer"].includes(actor);
        const expected = !allowed ? 403 : from === "student" ? 200 : 400;
        const res = await request(app)
          .patch(`/api/admin/users/${ids[from]}/role-upgrade`)
          .set("Authorization", `Bearer ${actors[actor].token}`);
        expect(res.status, `${actor}: ${from}`).to.equal(expected);
        expect(await roleOf(ids[from])).to.equal(expected === 200 ? "bde" : from);
        await db.query("UPDATE users SET role = $1 WHERE id = $2", [from, ids[from]]);
      }
  });
});
