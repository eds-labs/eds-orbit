import { describe, it, expect } from "vitest";
import { analyticsReportQuery, reportPeriod } from "./report-contract.ts";
describe("native analytics bounded reporting queries", () => {
  it("requires paired real dates and at most366 inclusive days", () => {
    for (const input of [
      { startDate: "2026-01-01" },
      { startDate: "2026-02-30", endDate: "2026-03-01" },
      { startDate: "2026-03-02", endDate: "2026-03-01" },
      { startDate: "2025-01-01", endDate: "2026-01-02" },
    ])
      expect(analyticsReportQuery.safeParse(input).success).toBe(false);
    expect(
      analyticsReportQuery.safeParse({
        startDate: "2024-01-01",
        endDate: "2024-12-31",
      }).success,
    ).toBe(true);
  });
  it("defaults according to site local date and preserves leap days", () => {
    const query = analyticsReportQuery.parse({});
    expect(
      reportPeriod(
        query,
        "America/Los_Angeles",
        new Date("2024-03-01T01:00:00Z"),
      ),
    ).toEqual({ startDate: "2024-02-02", endDate: "2024-02-29" });
    expect(
      reportPeriod(query, "Asia/Tokyo", new Date("2024-03-01T01:00:00Z"))
        .endDate,
    ).toBe("2024-03-01");
  });
  it("rejects injection, unknown tenant controls, unbounded pagination and sensitive URL filters", () => {
    for (const input of [
      { workspaceId: "spoof" },
      { dimension: "page;DROP TABLE events" },
      { limit: "201" },
      { offset: "10001" },
      { limit: "1e2" },
      { filterPage: "https://test.invalid/?token=secret" },
      { filterPage: "https://user:pass@test.invalid/" },
      { filterCountry: "DE\n" },
      { filterRegion: "a".repeat(101) },
    ])
      expect(analyticsReportQuery.safeParse(input).success).toBe(false);
    expect(
      analyticsReportQuery.parse({
        limit: "100",
        offset: "0",
        filterPage: "https://test.invalid/page",
      }).limit,
    ).toBe(100);
  });
});
