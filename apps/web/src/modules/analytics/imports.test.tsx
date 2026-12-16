import { describe, it, expect } from "vitest";
import { validComparisonRange, validGoalMappings } from "./import-api";
import { importText } from "./import-labels";
import { analyticsWeb } from "./manifest";
describe("native migration controls", () => {
  it("limits comparisons to valid inclusive 31-day ranges", () => {
    expect(validComparisonRange("2026-01-01", "2026-01-31")).toBe(true);
    expect(validComparisonRange("2026-01-01", "2026-02-01")).toBe(false);
    expect(validComparisonRange("2026-02-30", "2026-03-01")).toBe(false);
    expect(validComparisonRange("2026-01-02", "2026-01-01")).toBe(false);
  });
  it("requires distinct explicit source goals and valid revisions", () => {
    const goal = {
      externalGoalId: "7",
      nativeGoalId: "33333333-3333-4333-8333-333333333333",
      nativeGoalRevision: 2,
    };
    expect(validGoalMappings([goal])).toBe(true);
    expect(validGoalMappings([goal, goal])).toBe(false);
    expect(validGoalMappings([{ ...goal, nativeGoalRevision: 0 }])).toBe(false);
    expect(validGoalMappings([{ ...goal, externalGoalId: "0" }])).toBe(false);
    expect(validGoalMappings([])).toBe(true);
  });
  it("exposes a separate administration route and honest seven-day copy", () => {
    expect(
      analyticsWeb.views.find((view) => view.key === "analytics-imports")?.path,
    ).toBe("imports");
    expect(importText("en").sevenDays).toContain(
      "Synthetic fixtures do not meet",
    );
    expect(importText("de").noPrimarySwitch).toContain(
      "deaktiviert niemals Matomo",
    );
  });
});
