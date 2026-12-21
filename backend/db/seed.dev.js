// ============================================================================
// DEV / TEST SEED ONLY — NEVER RUN THIS AGAINST PRODUCTION.
//
// Creates well-known accounts (ADMIN001, STD25001, PROF001, DEV001) that all
// share the publicly documented password "password". On a production database
// these accounts are a backdoor (DEV001 is a platform-wide superuser).
//
// Usage (local/CI), after db/schema.sql:  node db/seed.dev.js
// Names and emails are encrypted, so this needs DATA_KEY like the API.
// ============================================================================
const { sealUser } = require("../services/crypto");

// bcrypt hash of "password" (services/securityChecks.js refuses it in production).
const SEED_PASSWORD_HASH = "$2b$10$gjbcSWvJAI698s1zi3ZVxOrvjzbkaAqZIK8jEkDSf6ixszON.EWji";

// Fixed ids so tests can address the seed accounts directly.
const SEED_IDS = {
  admin: "01940000-0000-7000-8000-000000000001",
  student: "01940000-0000-7000-8000-000000000002",
  teacher: "01940000-0000-7000-8000-000000000003",
  developer: "01940000-0000-7000-8000-000000000004",
};

const ACCOUNTS = [
  { id: SEED_IDS.admin, ref: "ADMIN001", nom: "Admin", prenom: "HEI", email: "stdhub.admin@gmail.com", pseudo: "ADMIN", role: "admin" },
  { id: SEED_IDS.student, ref: "STD25001", nom: "Rafanomezantsoa", prenom: "Ny Fatratra", email: "hei.fatratra@gmail.com", pseudo: "2spicy4uwu", role: "student" },
  { id: SEED_IDS.teacher, ref: "PROF001", nom: "Tester", prenom: "PROF", email: "tester@gmail.com", pseudo: "PROFTEST", role: "teacher" },
  { id: SEED_IDS.developer, ref: "DEV001", nom: "Developer", prenom: "HEI", email: "hei.dev@gmail.com", pseudo: "DEV", role: "developer" },
];

/** Inserts one user with an encrypted identity; returns its id. Used by tests too. */
async function insertUser(db, { id = null, ref, nom, prenom, email, pseudo, role, password = SEED_PASSWORD_HASH, first_login = false }) {
  const sealed = sealUser({ nom, prenom, email });
  const { rows } = await db.query(
    `INSERT INTO users (id, ref, nom, prenom, email, email_lookup, pseudo, password, role, first_login)
     VALUES (COALESCE($1, uuidv7()), $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [id, ref, sealed.nom, sealed.prenom, sealed.email, sealed.email_lookup, pseudo, password, role, first_login],
  );
  return rows[0].id;
}

async function seed(db) {
  for (const account of ACCOUNTS) await insertUser(db, { ...account, first_login: true });
}

if (require.main === module) {
  require("dotenv").config({ path: require("path").resolve(__dirname, "..", "..", ".env") });
  const db = require("./index");
  seed(db)
    .then(() => console.log(`Seeded ${ACCOUNTS.length} dev accounts.`))
    .catch((err) => {
      console.error("Seed failed:", err.message);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}

module.exports = { SEED_IDS, SEED_PASSWORD_HASH, insertUser, seed };
