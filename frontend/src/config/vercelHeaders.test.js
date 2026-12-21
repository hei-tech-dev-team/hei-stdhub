/* global describe, it */
import { expect } from "chai";
import { apiOrigins, contentSecurityPolicy, config } from "../../vercel.mjs";

const directive = (csp, name) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("Vercel security headers (#141)", () => {
  it("derives the API and WebSocket origins from VITE_API_URL", () => {
    expect(apiOrigins("https://api.example.com/api/")).to.deep.equal([
      "https://api.example.com",
      "wss://api.example.com",
    ]);
    expect(apiOrigins(undefined)).to.deep.equal([]);
  });

  it("keeps scripts strict and lets the app reach only its API", () => {
    const csp = contentSecurityPolicy("https://api.example.com");
    expect(directive(csp, "script-src")).to.equal("script-src 'self'");
    expect(csp).not.to.match(/script-src[^;]*unsafe/);
    expect(directive(csp, "connect-src")).to.include("https://api.example.com wss://api.example.com");
    expect(directive(csp, "frame-ancestors")).to.equal("frame-ancestors 'none'");
    expect(directive(csp, "object-src")).to.equal("object-src 'none'");
  });

  it("sends every security header on all paths", () => {
    const keys = config.headers.find((h) => h.source === "/(.*)").headers.map((h) => h.key);
    expect(keys).to.include.members([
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
});
