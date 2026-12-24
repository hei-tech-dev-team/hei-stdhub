/* global describe, it */
import { expect } from "chai";
import { buildReportContext, describeClient, sanitizeRoute } from "./reportContext.js";
import { clearLastErrorId, recordLastErrorId } from "./lastError.js";

describe("reportContext", () => {
  describe("sanitizeRoute", () => {
    it("drops query strings and fragments", () => {
      expect(sanitizeRoute("/archives?ue=WEB1#cours")).to.equal("/archives");
    });

    it("replaces identifiers and secrets in route segments", () => {
      expect(sanitizeRoute("/reports/01940000-0000-7000-8000-000000000002")).to.equal("/reports/[id]");
      expect(sanitizeRoute("/user/STD25001")).to.equal("/user/[ref]");
      expect(sanitizeRoute("/user/STD25001/profile")).to.equal("/user/[ref]/profile");
      expect(sanitizeRoute("/reset-password/secret-token")).to.equal("/reset-password/[token]");
    });

    it("leaves normal paths untouched", () => {
      expect(sanitizeRoute("/reports/new")).to.equal("/reports/new");
      expect(sanitizeRoute("")).to.equal("");
    });
  });

  describe("describeClient", () => {
    it("detects common desktop browsers and systems", () => {
      expect(
        describeClient("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"),
      ).to.deep.equal({ browser: "Chrome", os: "Windows" });
      expect(
        describeClient("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1 Version/17.0 Safari/605.1"),
      ).to.deep.equal({ browser: "Safari", os: "macOS" });
      expect(describeClient("Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0")).to.deep.equal({
        browser: "Firefox",
        os: "Linux",
      });
    });

    it("detects Edge, Opera and mobile systems", () => {
      expect(
        describeClient("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/126.0 Safari/537.36 Edg/126.0"),
      ).to.deep.equal({ browser: "Edge", os: "Windows" });
      expect(
        describeClient("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36 OPR/112.0"),
      ).to.deep.equal({ browser: "Opera", os: "Linux" });
      expect(
        describeClient("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1 Mobile/15E148 Safari/604.1"),
      ).to.deep.equal({ browser: "Safari", os: "iOS" });
      expect(
        describeClient("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"),
      ).to.deep.equal({ browser: "Chrome", os: "Android" });
    });

    it("falls back for unknown clients", () => {
      expect(describeClient("")).to.deep.equal({ browser: "Navigateur inconnu", os: "Système inconnu" });
    });
  });

  describe("buildReportContext", () => {
    it("builds a whitelisted context with sanitized route and ISO time", () => {
      const now = new Date("2026-12-23T10:15:30.000Z");
      const context = buildReportContext({
        pathname: "/reports/01940000-0000-7000-8000-000000000002?token=secret#frag",
        userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0 Safari/537.36",
        now,
        version: "1.9.3",
        lastErrorId: null,
      });
      expect(context).to.deep.equal({
        route: "/reports/[id]",
        app_version: "1.9.3",
        browser: "Chrome",
        os: "Linux",
        time: "2026-12-23T10:15:30.000Z",
      });
    });

    it("includes the last error id only when available", () => {
      clearLastErrorId();
      recordLastErrorId({ "x-request-id": "req-42" });
      const context = buildReportContext({
        pathname: "/chat",
        userAgent: "",
        now: new Date("2026-12-23T10:15:30.000Z"),
        version: "1.9.3",
      });
      expect(context.last_error_id).to.equal("req-42");
      clearLastErrorId();
      const withoutError = buildReportContext({
        pathname: "/chat",
        userAgent: "",
        now: new Date("2026-12-23T10:15:30.000Z"),
        version: "1.9.3",
      });
      expect(withoutError).to.not.have.property("last_error_id");
    });
  });
});
