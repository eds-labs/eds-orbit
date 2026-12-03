import { describe, expect, it } from "vitest";
import {
  createSourcePrice,
  type SourcePrice,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { resolvePriceQuantity } from "./prices.ts";

const revision: SourcePrice = {
  id: "00000000-0000-4000-8000-000000000001",
  sourceVersion: 2,
  currency: "EUR",
  net: "10.000000",
  unitCode: "piece",
  baseUnitCode: "piece",
  numerator: "1",
  denominator: "1",
  validFrom: "2026-01-01",
  createdAt: "2026-01-01T00:00:00.000Z",
  conditions: {
    tiers: [{ minQuantity: "20", net: "8.000000" }],
    discountTiers: [
      { minQuantity: "2", basisPoints: 1_000 },
      { minQuantity: "10", basisPoints: 2_500 },
    ],
  },
};

describe("purchase price discount tiers", () => {
  it("uses the highest qualifying discount unless an exact price tier applies", () => {
    expect(resolvePriceQuantity(revision, "1")).toBe(revision);
    expect(resolvePriceQuantity(revision, "2")).toMatchObject({
      net: "9.000000",
      appliedDiscountMinimum: "2",
      appliedDiscountBasisPoints: 1_000,
    });
    expect(resolvePriceQuantity(revision, "19.999999")).toMatchObject({
      net: "7.500000",
      appliedDiscountMinimum: "10",
      appliedDiscountBasisPoints: 2_500,
    });
    const exactPrice = resolvePriceQuantity(revision, "20");
    expect(exactPrice).toMatchObject({
      net: "8.000000",
      appliedTierMinimum: "20",
    });
    expect(exactPrice).not.toHaveProperty("appliedDiscountBasisPoints");
  });

  it.each([
    ["0.000001", 5_000, "0.000000"],
    ["0.000003", 5_000, "0.000002"],
    ["0.000005", 5_000, "0.000002"],
    ["9.999999", 10_000, "0.000000"],
    ["999999999999.999999", 1, "999899999999.999999"],
  ])("rounds %s once at %i basis points", (net, basisPoints, expected) => {
    const price = {
      ...revision,
      net,
      conditions: { discountTiers: [{ minQuantity: "1", basisPoints }] },
    };
    expect(resolvePriceQuantity(price, "1").net).toBe(expected);
  });

  it.each(
    [
      [],
      [{ minQuantity: "0", basisPoints: 100 }],
      [{ minQuantity: "1", basisPoints: 0 }],
      [{ minQuantity: "1", basisPoints: 10_001 }],
      [{ minQuantity: "1", basisPoints: 1.5 }],
      [
        { minQuantity: "2", basisPoints: 100 },
        { minQuantity: "02.000000", basisPoints: 200 },
      ],
      [
        { minQuantity: "2", basisPoints: 100 },
        { minQuantity: "1", basisPoints: 200 },
      ],
      Array.from({ length: 21 }, (_, index) => ({
        minQuantity: String(index + 1),
        basisPoints: 100,
      })),
    ].map((discountTiers) => ({ discountTiers })),
  )(
    "rejects an invalid discount tier condition on creation %#",
    (conditions) => {
      expect(
        createSourcePrice.safeParse({
          unitCode: revision.unitCode,
          currency: revision.currency,
          net: revision.net,
          validFrom: revision.validFrom,
          version: 1,
          conditions,
        }).success,
      ).toBe(false);
    },
  );
});
