import { describe, expect, it } from "vitest";
import { keywordOpportunity, keywordTrend } from "./keyword-opportunity.ts";

const months = [10, 10, 10, 20, 20, 20].map((searchVolume, index) => ({
  month: "2026-0" + (index + 1),
  searchVolume,
}));
const strategy = { intent: null, businessRelevance: 5, priority: 4 };

describe("SEO Opportunity v1", () => {
  it("reproduces a full calculation and shows the visibility evidence contribution", () => {
    const measurement = {
      searchVolume: 999,
      organicDifficulty: 20,
      intent: "commercial",
      monthlySearchVolumes: months,
    };
    const result = keywordOpportunity(strategy, measurement, 14);
    expect(result).toMatchObject({
      version: "seo-opportunity-v1",
      score: 86,
      complete: true,
      usedWeight: 100,
      trend: {
        change: 1,
        direction: "growing",
        peakMonths: ["2026-04", "2026-05", "2026-06"],
      },
      quickWin: true,
      highBusinessPotential: true,
    });
    expect(result).toEqual(keywordOpportunity(strategy, measurement, 14));
    expect(result.factors).toContainEqual({
      factor: "visibility",
      weight: 10,
      value: 1,
    });
  });

  it("distinguishes real zero volume from unavailable evidence", () => {
    const empty = { intent: null, businessRelevance: null, priority: null };
    expect(keywordOpportunity(empty, null)).toMatchObject({
      score: null,
      complete: false,
    });
    expect(
      keywordOpportunity(empty, {
        searchVolume: 0,
        organicDifficulty: null,
        intent: null,
        monthlySearchVolumes: [],
      }).factors,
    ).toContainEqual({ factor: "searchVolume", weight: 20, value: 0 });
  });

  it("does not interpolate missing months or treat missing prior volume as growth", () => {
    expect(
      keywordTrend(months.filter(({ month }) => month !== "2026-03")).change,
    ).toBeNull();
    expect(
      keywordTrend(
        months.map((row, i) => ({
          ...row,
          searchVolume: i < 3 ? 0 : row.searchVolume,
        })),
      ).change,
    ).toBeNull();
    expect(
      keywordTrend(
        months.map((row, i) => ({ ...row, searchVolume: i < 3 ? 20 : 10 })),
      ),
    ).toMatchObject({
      change: -0.5,
      direction: "declining",
    });
  });
});
