import { describe, expect, it } from "vitest";
import type {
  PublishedShippingRule,
  ShippingQuoteContext,
} from "../../../packages/schemas/src/logistics-shipping-profiles.ts";
import { evaluateProfileTariff } from "../src/modules/logistics/profile-tariff-evaluation.ts";

const context: ShippingQuoteContext = {
  country: "DE",
  postalCode: "25849",
  weightGrams: 2500,
  lengthMm: 250,
  widthMm: 200,
  heightMm: 100,
  orderValue: { net: "110.00", gross: "130.90", currency: "EUR" },
  currency: "EUR",
  customerId: null,
  customerGroupIds: [],
  shippingClassIds: [],
  hazardous: false,
  quantity: null,
  units: null,
  articleCount: 1,
  packages: { count: 2, status: "confirmed" },
};
const make = (
  kind: string,
  effect: PublishedShippingRule["effect"],
  conditions: PublishedShippingRule["conditions"] = {},
  priority = 1,
): PublishedShippingRule => ({
  id: kind,
  ruleId: kind,
  name: kind,
  version: 1,
  profileRevisionId: "revision",
  zoneId: null,
  priority,
  enabled: true,
  conditions,
  effect,
});
const fixed = (amount: string) => ({ amount, currency: "EUR" });
const base = make("base", { kind: "base", ...fixed("12") });
const profile = {
  profileId: "profile",
  version: 1,
  revisionId: "revision",
  basis: "net" as const,
};
const calculate = (rules: PublishedShippingRule[], input = context) =>
  evaluateProfileTariff(input, profile, rules, [], "allowed");

describe("versioned shipping price components", () => {
  it("waives the base price and applies an island surcharge followed by the configured discounts", () => {
    const waive = make(
      "threshold",
      { kind: "free_threshold", currency: "EUR" },
      {
        orderValue: { basis: "net", currency: "EUR", min: "100" },
      },
    );
    const island = make(
      "island",
      { kind: "surcharge", ...fixed("10") },
      {
        postal: { country: "DE", mode: "exact", value: "25849" },
      },
    );
    const loyalty = make("loyalty", { kind: "discount", ...fixed("2") });
    const percentage = make("special", {
      kind: "discount_percent",
      basisPoints: 2500,
      currency: "EUR",
    });
    const result = calculate([percentage, base, loyalty, island, waive]);
    expect(result).toMatchObject({ status: "priced", total: "6.00" });
    expect(result.parts.map(({ id, amount }) => [id, amount])).toEqual([
      ["base", "12.00"],
      ["threshold", "-12.00"],
      ["island", "10.00"],
      ["loyalty", "-2.00"],
      ["special", "-2.00"],
    ]);
  });

  it("carries an estimate and blocks a missing package count instead of guessing it", () => {
    const rule = make("pack", { kind: "per_package", ...fixed("3.50") });
    expect(
      calculate([rule], {
        ...context,
        packages: { count: 2, status: "estimated" },
      }),
    ).toMatchObject({
      status: "priced",
      total: "7.00",
      requiresPackageConfirmation: true,
    });
    expect(calculate([rule], { ...context, packages: null })).toMatchObject({
      status: "incomplete",
      total: null,
      issues: ["packages"],
    });
  });

  it("separates conflict, missing context, shipping denial and missing currency", () => {
    const rival = make("rival", { kind: "base", ...fixed("6") });
    expect(calculate([base, rival])).toMatchObject({
      status: "conflict",
      total: null,
      conflictingRevisionIds: ["base", "rival"],
    });
    expect(
      calculate(
        [
          base,
          make(
            "weight",
            { kind: "base", ...fixed("9") },
            {
              weightGrams: { min: 1000 },
            },
            2,
          ),
        ],
        { ...context, weightGrams: null },
      ),
    ).toMatchObject({
      status: "incomplete",
      issues: ["weight"],
      total: null,
    });
    expect(
      calculate([base, make("restriction", { kind: "exclude" })]),
    ).toMatchObject({ status: "excluded", total: null });
    expect(calculate([base], { ...context, currency: "GBP" })).toMatchObject({
      status: "unavailable",
      total: null,
    });
  });
});
