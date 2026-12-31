import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { E2E_ENV, ROOT } from "./env.js";

export default async function globalSetup() {
  if (E2E_ENV.NODE_ENV === "production") {
    throw new Error("E2E tests must not run in production.");
  }

  const client = new pg.Client({ connectionString: E2E_ENV.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT id, ref FROM users WHERE ref = ANY($1::text[])",
      [["STD25001", "DEV001", "PROF001", "ADMIN001"]],
    );
    const student = rows.find((row) => row.ref === "STD25001");
    if (rows.length !== 4) {
      throw new Error("Seed accounts are missing. Run backend/db/seed.dev.js first.");
    }

    const all = rows.map((row) => row.id);
    const staff = rows.filter((row) => ["DEV001", "ADMIN001"].includes(row.ref)).map((row) => row.id);

    const { rows: attachments } = await client.query(
      "SELECT storage_key FROM report_attachments WHERE uploader_id = $1 AND resource_type = 'image'",
      [student.id],
    );
    await client.query("DELETE FROM reports WHERE reporter_id = $1", [student.id]);
    await client.query(
      "DELETE FROM report_attachments WHERE uploader_id = $1 AND report_id IS NULL",
      [student.id],
    );
    await client.query("DELETE FROM content_reports");
    await client.query("DELETE FROM user_blocks");
    await client.query("DELETE FROM recovery_codes WHERE user_id = ANY($1::uuid[])", [staff]);
    await client.query("DELETE FROM user_two_factor WHERE user_id = ANY($1::uuid[])", [staff]);
    await client.query("DELETE FROM sessions WHERE user_id = ANY($1::uuid[])", [all]);
    await client.query(
      "UPDATE users SET first_login = FALSE WHERE id = ANY($1::uuid[])",
      [all],
    );
    await client.query("DELETE FROM rate_limits");

    for (const row of attachments) {
      await fs.rm(path.join(ROOT, "backend", "private-uploads", row.storage_key), {
        force: true,
      });
    }
  } finally {
    await client.end();
  }
}
