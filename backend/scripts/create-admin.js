#!/usr/bin/env node
// Creates an admin account from the server shell (#128): no seeded admin, no
// default password. The password is read from stdin so it never lands in the
// shell history or the process list.
//
//   echo -n "$PASSWORD" | npm run create-admin -- --ref ADMIN002 --nom Doe \
//     --prenom Jane --email jane@example.com --pseudo JaneAdmin
const path = require("path");
const { parseArgs } = require("util");
require("dotenv").config({ path: path.resolve(__dirname, "..", "..", ".env"), quiet: true });
const bcrypt = require("bcryptjs");

const MIN_PASSWORD_LENGTH = 12;

const readStdin = async () => {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, "");
};

async function main() {
  const { values } = parseArgs({
    options: {
      ref: { type: "string" },
      nom: { type: "string" },
      prenom: { type: "string" },
      email: { type: "string" },
      pseudo: { type: "string" },
    },
  });
  const missing = ["ref", "nom", "prenom", "email", "pseudo"].filter((k) => !values[k]?.trim());
  if (missing.length) throw new Error(`Missing --${missing.join(", --")}`);
  const ref = values.ref.trim().toUpperCase();
  if (!/^ADMIN\d{3,}$/.test(ref)) throw new Error("--ref must look like ADMIN002");

  const password = await readStdin();
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(`Password (stdin) must be at least ${MIN_PASSWORD_LENGTH} characters`);

  const db = require("../db");
  const { sealUser } = require("../services/crypto");
  const sealed = sealUser({
    nom: values.nom.trim(),
    prenom: values.prenom.trim(),
    email: values.email.trim().toLowerCase(),
  });
  const { rows } = await db.query(
    `INSERT INTO users (ref, nom, prenom, email, email_lookup, pseudo, password, role, first_login)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'admin', FALSE)
     RETURNING id, ref`,
    [ref, sealed.nom, sealed.prenom, sealed.email, sealed.email_lookup,
      values.pseudo.trim(), await bcrypt.hash(password, 10)],
  );
  console.log(`Admin ${rows[0].ref} created (id ${rows[0].id}).`);
}

// process.exit closes the pool that db/index.js opened on require.
main().then(() => process.exit(0), (err) => {
  console.error(`create-admin: ${err.message}`);
  process.exit(1);
});
