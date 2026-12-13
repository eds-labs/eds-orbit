import { describe, expect, it } from "vitest";
import { matomoGoalMeasurements } from "../marketing/analytics/seo-organic-outcomes.ts";
import { outcomePeriod } from "./strategy-analytics.ts";
import { seoOutcomeQuery } from "./strategy-analytics-contract.ts";

describe("SEO organic outcome arithmetic", () => {
  it("uses each source's closed calendar days, including across daylight saving", () => {
    const now = new Date("2026-03-29T22:30:00Z");
    expect(outcomePeriod({}, "Europe/Berlin", now)).toEqual({
      startDate: "2026-03-02",
      endDate: "2026-03-29",
    });
    expect(outcomePeriod({}, "America/Los_Angeles", now)).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-28",
    });
    expect(seoOutcomeQuery.safeParse({ startDate: "2026-10-01" }).success).toBe(
      false,
    );
    expect(
      seoOutcomeQuery.safeParse({
        startDate: "2026-10-01",
        endDate: "2026-12-30",
      }).success,
    ).toBe(false);
  });

  it("uses converted visits once per goal and preserves the separate event count", () => {
    const periods = ["2026-03-28", "2026-03-29"];
    const [dayOne, dayTwo] = periods as [string, string];
    const goals = [{ id: 1, name: "Registration" }];
    const rows = [
      { date: dayOne, goalId: null, count: 10, conversions: null },
      { date: dayOne, goalId: 1, count: 2, conversions: 5 },
      { date: dayTwo, goalId: null, count: 40, conversions: null },
      { date: dayTwo, goalId: 1, count: 3, conversions: 4 },
    ];
    expect(matomoGoalMeasurements(goals, periods, rows)[0]).toEqual({
      externalGoalId: "1",
      visits: 50,
      convertedVisits: 5,
      conversions: 9,
      rate: 0.1,
      coverage: { expectedDays: 2, importedDays: 2, missingDays: [] },
    });
    expect(
      matomoGoalMeasurements(goals, periods, [...rows, rows[1]!])[0],
    ).toMatchObject({
      visits: 40,
      convertedVisits: 3,
      conversions: 4,
      rate: null,
      coverage: { expectedDays: 2, importedDays: 1, missingDays: [dayOne] },
    });
    expect(
      matomoGoalMeasurements(
        goals,
        [dayOne],
        [
          { date: dayOne, goalId: null, count: 0, conversions: null },
          { date: dayOne, goalId: 1, count: 0, conversions: 0 },
        ],
      )[0],
    ).toMatchObject({
      visits: 0,
      convertedVisits: 0,
      conversions: 0,
      rate: null,
    });
    expect(matomoGoalMeasurements(goals, periods, [])[0]?.visits).toBeNull();
  });
});
