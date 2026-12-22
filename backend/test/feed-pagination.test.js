const { expect } = require("chai");
const request = require("supertest");
const app = require("../server");
const db = require("../db");
const { SEED_IDS } = require("./helpers/ids");

describe("FEED — cursor pagination", () => {
  let token;
  let ids;

  before(async () => {
    const res = await request(app).post("/api/auth/login").send({ ref: "STD25001", password: "password" });
    token = res.body.token;
    // Same timestamp on purpose: the id must break the tie.
    const { rows } = await db.query(
      `INSERT INTO posts (author_id, type, content, created_at)
       SELECT $1, 'post', 'feed-pagination', NOW() + INTERVAL '1 hour' FROM generate_series(1, 5) RETURNING id`,
      [SEED_IDS.student],
    );
    ids = rows.map((r) => r.id);
  });

  after(() => db.query("DELETE FROM posts WHERE id = ANY($1::uuid[])", [ids]));

  it("walks through every post once, page after page", async () => {
    const seen = [];
    let cursor;
    for (let page = 0; page < 3; page++) {
      const res = await request(app)
        .get("/api/posts")
        .query({ limit: 2, q: "feed-pagination", ...(cursor && { cursor_created_at: cursor.created_at, cursor_id: cursor.id }) })
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).to.equal(200);
      seen.push(...res.body.data.map((p) => p.id));
      expect(res.body.pagination.hasNextPage).to.equal(page < 2);
      cursor = res.body.pagination.nextCursor;
    }
    expect(seen).to.have.members(ids).and.have.length(5);
  });
});
