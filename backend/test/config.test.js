const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { validateConfig } = require("../services/config");

const valid = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  JWT_SECRET: "x".repeat(32),
  CLIENT_URL: "http://localhost:5173",
  VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  DATA_KEY: Buffer.alloc(32, 7).toString("base64"),
};

describe("CONFIG — startup validation (#189)", () => {
  it("accepts a complete configuration", () => {
    expect(validateConfig({ ...valid, NODE_ENV: "production" })).to.deep.equal([]);
  });

  it("reports every missing or blank required variable", () => {
    const errors = validateConfig({ CLIENT_URL: "  " });
    for (const k of ["DATABASE_URL", "JWT_SECRET", "CLIENT_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "DATA_KEY"])
      expect(errors).to.include(`${k} is required`);
  });

  it("refuses a JWT secret shorter than 32 bytes in production only", () => {
    const weak = { ...valid, JWT_SECRET: "replace-with-32-random-bytes" };
    expect(validateConfig({ ...weak, NODE_ENV: "production" })).to.have.length(1);
    expect(validateConfig({ ...weak, NODE_ENV: "development" })).to.deep.equal([]);
  });

  it("refuses a DATA_KEY that is not 32 bytes", () => {
    expect(validateConfig({ ...valid, DATA_KEY: Buffer.alloc(16).toString("base64") })).to.have.length(1);
  });

  it("refuses a DATABASE_URL that is not a postgres URL", () => {
    expect(validateConfig({ ...valid, DATABASE_URL: "mysql://x" })).to.have.length(1);
  });

  it("documents every variable the backend reads in .env.example", () => {
    const root = path.join(__dirname, "../..");
    const documented = fs.readFileSync(path.join(root, ".env.example"), "utf8");
    const sources = fs
      .readdirSync(path.join(root, "backend"), { recursive: true })
      .filter((f) => f.endsWith(".js") && !/^(node_modules|test|uploads)\b/.test(f));
    const used = new Set(
      sources.flatMap((f) =>
        [...fs.readFileSync(path.join(root, "backend", f), "utf8").matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]),
      ),
    );
    expect(used).to.include("DATABASE_URL");
    expect([...used].filter((name) => !new RegExp(`^(# )?${name}=`, "m").test(documented))).to.deep.equal([]);
  });
});
