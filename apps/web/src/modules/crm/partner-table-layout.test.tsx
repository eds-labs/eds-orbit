import { describe, expect, it } from "vitest";
import { partnerTableDefaults } from "./partner-table-layout";

describe("CRM Studio table adapter", () => {
  it("accepts independent authorized directory filters", () => {
    expect(partnerTableDefaults({ q: "Sample", role: "supplier", status: "blocked" })).toEqual({
      q: "Sample",
      view: "supplier",
      status: "blocked",
    });
  });
  it("uses the existing blocked directory shortcut and ignores unknown operands", () => {
    expect(partnerTableDefaults({ role: "unknown", status: "blocked" })).toEqual({
      q: "",
      view: "blocked",
      status: "blocked",
    });
    expect(partnerTableDefaults({ status: "private-financial-data" })).toEqual({
      q: "",
      view: "all",
      status: "",
    });
  });
});
