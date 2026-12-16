/* global describe, it */
import { expect } from "chai";
import { safeUrl } from "./safeUrl.js";

describe("safeUrl", () => {
  it("keeps https URLs and app-relative paths", () => {
    expect(safeUrl("https://drive.google.com/file/d/1")).to.equal("https://drive.google.com/file/d/1");
    expect(safeUrl("/uploads/posts/a.pdf")).to.equal("/uploads/posts/a.pdf");
    expect(safeUrl("http://localhost:3001/uploads/a.png")).to.equal("http://localhost:3001/uploads/a.png");
  });

  it("rejects script, data, plain http and protocol-relative URLs", () => {
    for (const bad of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://example.com",
      "//evil.example",
      "/\\evil.example",
      "not a url",
      "",
      null,
    ]) {
      expect(safeUrl(bad), String(bad)).to.equal(null);
    }
  });
});
