const { expect } = require("chai");

describe("CLIENT IP (#136)", () => {
  const file = require.resolve("../middleware/clientIp");
  const saved = { RENDER: process.env.RENDER, AUTH_PROXY_SECRET: process.env.AUTH_PROXY_SECRET };
  const restore = () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  // The secret is read when the module loads. A fresh copy, and the shared one stays in place.
  const ipOf = (headers, env = {}) => {
    const shared = require.cache[file];
    delete require.cache[file];
    delete process.env.RENDER;
    Object.assign(process.env, { AUTH_PROXY_SECRET: "proxy-secret" }, env);
    const req = { headers, ip: "10.0.0.1" };
    require(file)(req, {}, () => {});
    if (shared) require.cache[file] = shared;
    return req.clientIp;
  };
  afterEach(restore);

  it("reads the address given by Render's edge on a direct call", () => {
    expect(ipOf({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 10.0.0.1" }, { RENDER: "true" })).to.equal("203.0.113.7");
  });

  it("ignores that header anywhere else, where a client can forge it", () => {
    expect(ipOf({ "cf-connecting-ip": "203.0.113.7" })).to.equal("10.0.0.1");
  });

  it("trusts X-Forwarded-For only with the proxy secret, before the edge address", () => {
    const headers = { "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "203.0.113.7" };
    expect(ipOf({ ...headers, "x-proxy-secret": "proxy-secret" }, { RENDER: "true" })).to.equal("198.51.100.1");
    expect(ipOf({ ...headers, "x-proxy-secret": "wrong" }, { RENDER: "true" })).to.equal("203.0.113.7");
  });
});
