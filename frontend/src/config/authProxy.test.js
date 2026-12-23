/* global describe, it */
import { expect } from "chai";
import proxy, { authPath } from "../../api/auth/[...path].js";
import twoFactorProxy from "../../api/auth/2fa/[action].js";

describe("auth proxy path", () => {
  it("reads the path from the URL, without the query string", () => {
    expect(authPath("/api/auth/login")).to.equal("login");
    expect(authPath("/api/auth/sessions/abc?x=1")).to.equal("sessions/abc");
  });

  it("gives an empty path for the bare prefix", () => {
    expect(authPath("/api/auth")).to.equal("");
    expect(authPath("/api/auth/")).to.equal("");
  });

  it("serves the two-segment 2FA routes with the same proxy (#181)", () => {
    expect(twoFactorProxy).to.equal(proxy);
    expect(authPath("/api/auth/2fa/verify")).to.equal("2fa/verify");
  });
});
