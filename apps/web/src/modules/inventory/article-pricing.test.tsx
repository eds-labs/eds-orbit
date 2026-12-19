import { describe, expect, it } from "vitest";
import { parsePricingTax } from "./article-pricing-context";
import { isPricingSection, visibleArticlePricingSections } from "./article-pricing";

describe("article pricing navigation", () => {
  const sales = { sales: true, conditions: false, prepare: false, approve: false, calculation: false };
  const sections = (capabilities: typeof sales | null, purchase: boolean) =>
    visibleArticlePricingSections(capabilities, purchase).map(({ id }) => id);

  it("uses the Sales and Purchasing access decisions independently", () => {
    expect(sections(null, false)).toEqual([]);
    expect(sections(null, true)).toEqual(["pricing-overview", "pricing-purchase", "pricing-history"]);
    expect(sections(sales, false)).toEqual(["pricing-overview", "pricing-sales", "pricing-conditions", "pricing-history"]);
    expect(sections({ ...sales, calculation: true }, true)).toEqual([
      "pricing-overview", "pricing-sales", "pricing-purchase", "pricing-conditions", "pricing-calculation", "pricing-history",
    ]);
    expect(isPricingSection("stock")).toBe(false);
  });

  it("accepts explicit zero tax and exact basis points for a preview", () => {
    expect(parsePricingTax("")).toBeUndefined();
    expect(parsePricingTax("0")).toBe(0);
    expect(parsePricingTax("19,01")).toBe(1901);
    expect(parsePricingTax("100.01")).toBeNull();
    expect(parsePricingTax("19.001")).toBeNull();
  });
});
