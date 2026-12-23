#!/usr/bin/env node
// Creates an admin or developer account from the server shell (#128, #131), the
// only way to get one: no seeded account, no
// default password. The password is read from stdin so it never lands in the
// shell history or the process list.
//
//   echo -n "$PASSWORD" | npm run create-admin -- --ref ADMIN002 --nom Doe \
//     --prenom Jane --email jane@example.com --pseudo JaneAdmin
//
// Same options for a developer (--ref DEV001) with `npm run create-dev`. Either
// role works once its second factor is on, asked at the first login (#181).
const path = require("path");
const { parseArgs } = require("util");
require("dotenv").config({ path: path.resolve(__dirname, "..", "..", ".env"), quiet: true });
const bcrypt = require("bcryptjs");

const MIN_PASSWORD_LENGTH = 12;
const ROLES = {
  admin: { label: "Admin", ref: /^ADMIN\d{3,}$/, example: "ADMIN002" },
  developer: { label: "Developer", ref: /^DEV\d{3,}$/, example: "DEV001" },
};

const readStdin = async () => {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, "");
};

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: "string", default: "admin" },
      ref: { type: "string" },
      nom: { type: "string" },
      prenom: { type: "string" },
      email: { type: "string" },
      pseudo: { type: "string" },
    },
  });
  const missing = ["ref", "nom", "prenom", "email", "pseudo"].filter((k) => !values[k]?.trim());
  if (missing.length) throw new Error(`Missing --${missing.join(", --")}`);
  const kind = ROLES[values.role];
  if (!kind) throw new Error("--role must be admin or developer");
  const ref = values.ref.trim().toUpperCase();
  if (!kind.ref.test(ref)) throw new Error(`--ref must look like ${kind.example}`);
  const maxDevs = parseInt(process.env.MAX_DEV_ACCOUNTS || "3", 10);

  const password = await readStdin();
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(`Password (stdin) must be at least ${MIN_PASSWORD_LENGTH} characters`);

  const db = require("../db");
  const { sealUser } = require("../services/crypto");
  const { logAdminAction } = require("../services/auditLog");
  const { alertPrivileged } = require("../services/notificationService");
  const sealed = sealUser({
    nom: values.nom.trim(),
    prenom: values.prenom.trim(),
    email: values.email.trim().toLowerCase(),
  });
  const { rows } = await db.query(
    `INSERT INTO users (ref, nom, prenom, email, email_lookup, pseudo, password, role, first_login)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8::user_role, FALSE
     WHERE $8 <> 'developer' OR (SELECT COUNT(*) FROM users WHERE role = 'developer') < $9::int
     RETURNING id, ref`,
    [ref, sealed.nom, sealed.prenom, sealed.email, sealed.email_lookup,
      values.pseudo.trim(), await bcrypt.hash(password, 10), values.role, maxDevs],
  );
  if (!rows[0]) throw new Error(`There are already ${maxDevs} developer accounts (MAX_DEV_ACCOUNTS)`);
  await logAdminAction({}, "user.create_privileged", rows[0].id, { ref, role: values.role, source: "script" });
  await alertPrivileged(`Nouveau compte ${values.role === "admin" ? "admin" : "développeur"}`, `Le compte ${ref} a été créé depuis le serveur.`);
  console.log(`${kind.label} ${rows[0].ref} created (id ${rows[0].id}).`);
}

// process.exit closes the pool that db/index.js opened on require.
main().then(() => process.exit(0), (err) => {
  console.error(`create-admin: ${err.message}`);
  process.exit(1);
});
