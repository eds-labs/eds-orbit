import { describe, it, expect } from "vitest";
import {
  calculateComparisonDay,
  comparisonGate,
} from "./comparison-calculation.ts";
import { comparisonQuery } from "./comparison-contract.ts";
import type {
  ImportSpec,
  ImportedHistoryRow,
} from "../../../../../packages/analytics-store/src/import-contract.ts";
import type { AnalyticsReportResult } from "../../../../../packages/analytics-store/src/reporting.ts";
const date = "2026-12-01";
const spec = {
  timezone: "UTC",
  metricDefinition: "matomo-v1",
  goalMappings: [],
} as unknown as ImportSpec;
function report() {
  return {
    period: { end: "2026-12-02T00:00:00Z", timezone: "UTC" },
    metrics: { pageviews: 5, sessions: 2, visitors: null },
    dataThrough: "2026-12-01T22:00:00Z",
    quality: {
      status: "partial",
      reasons: ["OBSERVATION_COVERAGE_UNKNOWN"],
      coverage: { totalEvents: 5 },
    },
  } as AnalyticsReportResult;
}
function row() {
  return {
    date,
    report: "daily",
    reportMethod: "VisitsSummary.get",
    segment: "all",
    timezone: "UTC",
    metricDefinition: "matomo-v1",
    metrics: { pageviews: 4, sessions: 0, visitors: 3 },
    sourceReceivedAt: "2026-12-02T01:00:00Z",
    sourceUpdatedAt: "2026-12-02T01:00:00Z",
    complete: true,
    limitations: [],
  } as unknown as ImportedHistoryRow;
}
describe("provider daily comparison", () => {
  it("compares exact daily observations without claiming census or inventing zero denominators", () => {
    const r = calculateComparisonDay(
      date,
      report(),
      [row()],
      spec,
      new Date("2026-12-03"),
    );
    expect(r.comparable).toBe(true);
    expect(r.reasons).not.toContain("MATOMO_COVERAGE_NOT_CONFIRMED");
    expect(r.delta.pageviews).toEqual({ absolute: 1, relative: 0.25 });
    expect(r.delta.sessions).toEqual({ absolute: 2, relative: null });
    expect(r.delta.visitors).toBeNull();
    expect(r.delta.conversions).toBeNull();
  });
  it("never sums ambiguous summary rows or substitutes page/organic denominators", () => {
    for (const rows of [
      [row(), row()],
      [{ ...row(), report: "page" }],
      [{ ...row(), segment: "organic_search" }],
      [{ ...row(), timezone: "Europe/Berlin" }],
    ]) {
      const r = calculateComparisonDay(
        date,
        report(),
        rows as ImportedHistoryRow[],
        spec,
      );
      expect(r.comparable).toBe(false);
      expect(r.matomo.sessions).toBeNull();
    }
  });
  it("withholds the completed-day gate for open periods, missing observations and backlog", () => {
    expect(
      calculateComparisonDay(
        date,
        report(),
        [row()],
        spec,
        new Date("2026-12-01T23:59:59Z"),
      ).comparable,
    ).toBe(false);
    const missing = report();
    missing.quality.coverage.totalEvents = 0;
    expect(
      calculateComparisonDay(date, missing, [row()], spec).comparable,
    ).toBe(false);
    expect(
      calculateComparisonDay(
        date,
        report(),
        [{ ...row(), complete: false }],
        spec,
      ).comparable,
    ).toBe(false);
    expect(
      calculateComparisonDay(
        date,
        report(),
        [{ ...row(), sourceUpdatedAt: "2026-12-01T12:00:00Z" }],
        spec,
      ).comparable,
    ).toBe(false);
    expect(
      calculateComparisonDay(
        date,
        report(),
        [{ ...row(), sourceUpdatedAt: undefined }],
        spec,
      ).comparable,
    ).toBe(false);
    const pending = report();
    pending.quality.reasons.push("PENDING_EVENTS");
    expect(
      calculateComparisonDay(date, pending, [row()], spec).comparable,
    ).toBe(false);
    expect(
      calculateComparisonDay(
        date,
        report(),
        [{ ...row(), limitations: ["TRUNCATED"] }],
        spec,
      ).comparable,
    ).toBe(false);
  });
  it("requires seven consecutive paired days and never grants automatic switch approval", () => {
    const one = calculateComparisonDay(date, report(), [row()], spec),
      days = Array.from({ length: 7 }, (_, i) => ({
        ...one,
        date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      }));
    expect(comparisonGate(days)).toMatchObject({
      minimumWindowMet: true,
      consecutiveDays: 7,
      providerSwitchApproved: false,
    });
    days[3].comparable = false;
    expect(comparisonGate(days)).toMatchObject({
      minimumWindowMet: false,
      observedComparableDays: 6,
      consecutiveDays: 3,
    });
    days[3].comparable = true;
    days[6].date = "2026-12-09";
    expect(comparisonGate(days).minimumWindowMet).toBe(false);
  });
  it("compares only explicitly mapped same-revision goal facts and does not invent missing outcomes", () => {
    const mapping = {
      externalGoalId: "7",
      nativeGoalId: "goal",
      nativeGoalRevision: 2,
    };
    const n = {
      ...report(),
      goals: [
        {
          goalId: "goal",
          goalRevision: 2,
          name: "Checkout",
          conversions: 3,
          browserObservedConversions: 2,
          serverRequired: false,
        },
      ],
    } as any;
    const g = {
      ...row(),
      report: "conversion",
      reportMethod: "Goals.get",
      externalGoalId: "7",
      goalMapping: mapping,
      metrics: { conversions: 2 },
    } as ImportedHistoryRow;
    const r = calculateComparisonDay(date, n, [row(), g], {
      ...spec,
      goalMappings: [mapping],
    });
    expect(r.delta.conversions).toEqual({ absolute: 1, relative: 0.5 });
    expect(r.goalComparisons).toEqual([
      {
        ...mapping,
        nativeGoalName: "Checkout",
        definition: "mapped-browser-goal-observations-v1",
        native: 2,
        matomo: 2,
        delta: { absolute: 0, relative: 0 },
      },
    ]);
    expect(
      calculateComparisonDay(
        date,
        { ...n, goals: [{ ...n.goals[0], serverRequired: true }] },
        [row(), g],
        { ...spec, goalMappings: [mapping] },
      ).goalComparisons,
    ).toBeUndefined();
    g.complete = false;
    expect(
      calculateComparisonDay(date, n, [row(), g], {
        ...spec,
        goalMappings: [mapping],
      }).delta.conversions,
    ).toBeNull();
    g.complete = true;
    g.goalMapping!.nativeGoalRevision = 3;
    expect(
      calculateComparisonDay(date, n, [row(), g], {
        ...spec,
        goalMappings: [{ ...mapping, nativeGoalRevision: 2 }],
      }).delta.conversions,
    ).toBeNull();
  });
  it("bounds dates and rejects hidden tenant controls", () => {
    const input = {
      importId: "00000000-0000-4000-8000-000000000001",
      startDate: date,
      endDate: "2026-12-31",
    };
    expect(comparisonQuery.safeParse(input).success).toBe(true);
    expect(
      comparisonQuery.safeParse({ ...input, endDate: "2027-01-01" }).success,
    ).toBe(false);
    expect(
      comparisonQuery.safeParse({ ...input, workspaceId: "spoof" }).success,
    ).toBe(false);
  });
});
