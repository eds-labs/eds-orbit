import { describe, expect, it } from "vitest";
import {
  calculateMetrics,
  proposalAmount,
  roundedProposal,
} from "./article-calculation-math.ts";

describe("article profitability arithmetic", () => {
  it("calculates exact margins after the applicable sale discount", () => {
    expect(
      calculateMetrics(85_000_000n, [40_000_000n, 1n], "5", 2, "current"),
    ).toEqual({
      priceSource: "current",
      grossProfitNet: "45.00",
      marginPercent: "52.94",
      markupPercent: "112.50",
      contributionNet: "40.00",
    });
  });

  it("separates margin, markup and explicit price endings", () => {
    const cost = [40_000_000n, 1n] as const;
    const margin = proposalAmount(
      { kind: "targetMargin", basisPoints: 2000 },
      cost,
      null,
    )!;
    const markup = proposalAmount(
      { kind: "markup", basisPoints: 2000 },
      cost,
      null,
    )!;
    expect(roundedProposal(margin, 2, "none")).toBe(50_000_000n);
    expect(roundedProposal(markup, 2, "none")).toBe(48_000_000n);
    expect(roundedProposal(margin, 2, "99")).toBe(50_990_000n);
    expect(roundedProposal([50_990_001n, 1n], 2, "99")).toBe(51_990_000n);
    expect(roundedProposal([1n, 2n], 6, "none")).toBe(0n);
  });

  it("preserves zero, unavailable values and negative return", () => {
    expect(
      calculateMetrics(500_000n, [0n, 1n], undefined, 2, "current"),
    ).toMatchObject({
      grossProfitNet: "0.50",
      marginPercent: "100.00",
      markupPercent: null,
      contributionNet: null,
    });
    expect(
      calculateMetrics(0n, [100_000n, 1n], "0", 2, "proposal"),
    ).toMatchObject({
      grossProfitNet: "-0.10",
      marginPercent: null,
      markupPercent: "-100.00",
      contributionNet: "-0.10",
    });
    expect(calculateMetrics(100n, null, "0", 6, "current")).toMatchObject({
      grossProfitNet: null,
      marginPercent: null,
      markupPercent: null,
      contributionNet: null,
    });
  });
});
