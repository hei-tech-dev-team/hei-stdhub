/* global describe, it */
import { expect } from "chai";
import fs from "node:fs";

// Static on purpose: Vercel Git builds do not evaluate computed values in vercel.mjs.
const config = JSON.parse(fs.readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
// Production, then preproduction (#192): must match VITE_API_URL on Vercel
const API_HOSTS = ["stdhub-zcfb.onrender.com", "hei-stdhub-preprod.onrender.com"];

const allPaths = config.headers.find((h) => h.source === "/(.*)").headers;
const csp = allPaths.find((h) => h.key === "Content-Security-Policy").value;
const directive = (name) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("Vercel security headers (#141)", () => {
  it("keeps scripts strict and lets the app reach only its APIs", () => {
    expect(directive("script-src")).to.equal("script-src 'self'");
    expect(csp).not.to.match(/script-src[^;]*unsafe/);
    const apis = API_HOSTS.map((host) => `https://${host} wss://${host}`).join(" ");
    expect(directive("connect-src")).to.equal(`connect-src 'self' ${apis} https://res.cloudinary.com`);
    // The service worker refetches fonts under connect-src, so they must be ours.
    expect(directive("font-src")).to.equal("font-src 'self'");
    expect(directive("frame-ancestors")).to.equal("frame-ancestors 'none'");
    expect(directive("object-src")).to.equal("object-src 'none'");
  });

  it("sends every security header on all paths", () => {
    expect(allPaths.map((h) => h.key)).to.include.members([
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
    ]);
  });

  it("keeps /api/* out of the SPA fallback so the auth proxy runs", () => {
    const [rewrite] = config.rewrites;
    const matches = (path) => new RegExp(`^${rewrite.source}$`).test(path);
    expect(matches("/chat")).to.equal(true);
    expect(matches("/")).to.equal(true);
    expect(matches("/api/auth/refresh")).to.equal(false);
  });

  it("answers 404 for a missing asset instead of index.html", () => {
    expect(new RegExp(`^${config.rewrites[0].source}$`).test("/assets/HomePage-old.js")).to.equal(false);
  });
});
