/* global describe, it */
import { expect } from "chai";
import { authPath } from "../../api/auth/[...path].js";

describe("auth proxy path", () => {
  it("reads the path from the URL, without the query string", () => {
    expect(authPath("/api/auth/login")).to.equal("login");
    expect(authPath("/api/auth/sessions/abc?x=1")).to.equal("sessions/abc");
  });

  it("gives an empty path for the bare prefix", () => {
    expect(authPath("/api/auth")).to.equal("");
    expect(authPath("/api/auth/")).to.equal("");
  });
});
