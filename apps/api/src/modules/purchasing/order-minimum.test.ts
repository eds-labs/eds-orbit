import { describe, expect, it } from "vitest";
import {
  requirePurchaseOrderMinimum,
  reviewPurchaseOrderMinimum,
  sumPurchaseGoodsNet,
} from "./order-minimum.ts";

const supplier = {
  orderMinimumCurrency: "EUR",
  minimumOrderNetMicros: 10_000_000n,
  smallOrderSurchargeNetMicros: 1_000_009n,
  version: 3,
};

describe("purchase minimum roles in exact net totals", () => {
  it("multiplies fractional order units and rounds each line once, half-even", () => {
    expect(
      sumPurchaseGoodsNet([
        { quantity: "0.5", net: "0.000001" },
        { quantity: "0.5", net: "0.000003" },
        { quantity: "2.5", net: "3.123456" },
      ]),
    ).toBe(7_808_642n);
  });

  it.each([
    { goods: 9_999_999n, applied: "1.000009", total: "11.000008" },
    { goods: 10_000_000n, applied: null, total: "10.000000" },
    { goods: 10_000_001n, applied: null, total: "10.000001" },
  ])(
    "applies the fee once strictly below the threshold ($goods)",
    ({ goods, applied, total }) => {
      const review = reviewPurchaseOrderMinimum(supplier, "EUR", goods);
      expect(review).toMatchObject({
        state: "ready",
        amounts: {
          totalNet: total,
          minimumOrder: { appliedSurchargeNet: applied },
        },
      });
      expect(() => requirePurchaseOrderMinimum(review, 3)).not.toThrow();
    },
  );

  it("keeps other order fees outside the minimum and requires an explicit exception", () => {
    const review = reviewPurchaseOrderMinimum(
      { ...supplier, smallOrderSurchargeNetMicros: null },
      "EUR",
      9_000_000n,
      3_000_000n,
    );
    expect(review).toMatchObject({
      state: "minimum_blocked",
      amounts: { goodsNet: "9.000000", totalNet: "12.000000" },
    });
    expect(() => requirePurchaseOrderMinimum(review, 3)).toThrow(
      expect.objectContaining({ code: "PURCHASE_MINIMUM_ORDER_VALUE" }),
    );
  });

  it("distinguishes a zero surcharge from an absent exception", () => {
    const review = reviewPurchaseOrderMinimum(
      { ...supplier, smallOrderSurchargeNetMicros: 0n },
      "EUR",
      9_000_000n,
    );
    expect(review).toMatchObject({
      state: "ready",
      amounts: {
        totalNet: "9.000000",
        minimumOrder: { appliedSurchargeNet: "0.000000" },
      },
    });
  });

  it("holds the wrong currency, an unreviewed rule and changed terms", () => {
    const wrongCurrency = reviewPurchaseOrderMinimum(
      supplier,
      "USD",
      20_000_000n,
    );
    expect(() => requirePurchaseOrderMinimum(wrongCurrency, 3)).toThrow(
      expect.objectContaining({ code: "PURCHASE_MINIMUM_CURRENCY_MISMATCH" }),
    );
    const healthy = reviewPurchaseOrderMinimum(supplier, "EUR", 20_000_000n);
    for (const reviewed of [undefined, 2]) {
      expect(() => requirePurchaseOrderMinimum(healthy, reviewed)).toThrow(
        expect.objectContaining({ code: "PURCHASE_MINIMUM_VERSION_CONFLICT" }),
      );
    }
    const without = reviewPurchaseOrderMinimum(
      {
        orderMinimumCurrency: null,
        minimumOrderNetMicros: null,
        smallOrderSurchargeNetMicros: null,
        version: 4,
      },
      "EUR",
      1_000_000n,
    );
    expect(() => requirePurchaseOrderMinimum(without)).not.toThrow();
    expect(() => requirePurchaseOrderMinimum(without, 3)).toThrow(
      expect.objectContaining({ code: "PURCHASE_MINIMUM_VERSION_CONFLICT" }),
    );
  });
});
