const { expect } = require("chai");
const { encrypt, decrypt, lookup, emailLookup, openRow } = require("../services/crypto");

describe("CRYPTO — personal data at rest (#146)", () => {
  it("round-trips text and never stores it in clear", () => {
    const secret = "Rendez-vous à 18h, bureau 2 🙂";
    const stored = encrypt(secret);
    expect(stored).to.match(/^v1:/);
    expect(stored).not.to.include("Rendez-vous");
    expect(decrypt(stored)).to.equal(secret);
  });

  it("uses a fresh IV: the same text encrypts differently each time", () => {
    expect(encrypt("same")).not.to.equal(encrypt("same"));
  });

  it("passes null through and rejects tampered data", () => {
    expect(encrypt(null)).to.equal(null);
    expect(decrypt(undefined)).to.equal(undefined);
    const stored = encrypt("intact");
    const tampered = stored.slice(0, -4) + (stored.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(() => decrypt(tampered)).to.throw();
    expect(() => decrypt("plain text")).to.throw();
  });

  it("gives deterministic lookups, normalised for emails", () => {
    expect(lookup("CODE-1")).to.equal(lookup("CODE-1"));
    expect(lookup("CODE-1")).not.to.equal(lookup("CODE-2"));
    expect(emailLookup("  Hei.Test@Gmail.com ")).to.equal(emailLookup("hei.test@gmail.com"));
    expect(lookup("x")).to.match(/^[0-9a-f]{64}$/);
  });

  it("decrypts only the named fields of a row", () => {
    const row = { id: "a", email: encrypt("a@b.c"), pseudo: "A" };
    expect(openRow(row, ["email", "nom"])).to.deep.equal({ id: "a", email: "a@b.c", pseudo: "A" });
  });
});
