/* global describe, it */
import { expect } from "chai";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  STATUS_STEPS,
  formatReportDate,
} from "./reportUi.js";

describe("reportUi helpers", () => {
  it("exposes the report categories and labels", () => {
    expect(CATEGORIES.map((item) => item.value)).to.deep.equal([
      "bug",
      "account_login",
      "security",
      "content_not_loading",
      "other",
    ]);
    expect(CATEGORY_LABELS.security).to.be.a("string").and.not.empty;
  });

  it("exposes status and priority labels in timeline order", () => {
    expect(STATUS_STEPS).to.deep.equal(["received", "in_progress", "resolved", "closed"]);
    for (const status of STATUS_STEPS) expect(STATUS_LABELS[status]).to.be.a("string").and.not.empty;
    for (const priority of ["low", "normal", "high", "urgent"]) {
      expect(PRIORITY_LABELS[priority]).to.be.a("string").and.not.empty;
    }
  });

  it("formats valid dates and falls back for missing or invalid values", () => {
    expect(formatReportDate(null)).to.equal("—");
    expect(formatReportDate("not a date")).to.equal("—");
    const formatted = formatReportDate("2026-12-23T10:15:30.000Z");
    expect(formatted).to.be.a("string").and.not.equal("—");
    expect(formatted).to.match(/2026/);
  });
});
