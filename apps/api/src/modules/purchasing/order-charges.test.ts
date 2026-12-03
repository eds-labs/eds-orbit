import { describe, expect, it } from "vitest";
import {
  requirePurchaseOrderCharges,
  reviewPurchaseOrderCharges,
} from "./order-charges.ts";

const supplier = {
  orderMinimumCurrency: null,
  minimumOrderNetMicros: null,
  smallOrderSurchargeNetMicros: null,
  freightCurrency: "EUR",
  freightNetMicros: 4_210_009n,
  freeFreightMinimumNetMicros: 100_000_000n,
  version: 3,
};

describe("freight in purchase release amounts", () => {
  it.each([
    {
      goods: 99_999_999n,
      appliedFreightNet: "4.210009",
      waived: false,
      totalNet: "104.210008",
    },
    {
      goods: 100_000_000n,
      appliedFreightNet: "0.000000",
      waived: true,
      totalNet: "100.000000",
    },
    {
      goods: 100_000_001n,
      appliedFreightNet: "0.000000",
      waived: true,
      totalNet: "100.000001",
    },
  ])(
    "enforces the inclusive freight-free threshold ($goods)",
    ({ goods, appliedFreightNet, waived, totalNet }) => {
      const review = reviewPurchaseOrderCharges(supplier, "EUR", goods);
      expect(review).toMatchObject({
        state: "ready",
        amounts: {
          totalNet,
          freight: { appliedFreightNet, waived, supplierVersion: 3 },
        },
      });
      expect(() => requirePurchaseOrderCharges(review, 3)).not.toThrow();
    },
  );

  it("uses goods net before all other charges for the freight and minimum thresholds", () => {
    const review = reviewPurchaseOrderCharges(
      {
        ...supplier,
        orderMinimumCurrency: "EUR",
        minimumOrderNetMicros: 105_000_000n,
        smallOrderSurchargeNetMicros: 3_000_002n,
      },
      "EUR",
      99_000_000n,
      2_000_001n,
    );
    expect(review).toMatchObject({
      state: "ready",
      amounts: {
        goodsNet: "99.000000",
        totalNet: "108.210012",
        minimumOrder: { appliedSurchargeNet: "3.000002" },
        freight: { waived: false, appliedFreightNet: "4.210009" },
      },
    });
  });

  it("distinguishes no rule, a fixed charge and an explicit zero threshold", () => {
    const unset = reviewPurchaseOrderCharges(
      {
        ...supplier,
        freightCurrency: null,
        freightNetMicros: null,
        freeFreightMinimumNetMicros: null,
      },
      "EUR",
      1_000_000n,
    );
    expect(unset.amounts).toEqual({
      goodsNet: "1.000000",
      totalNet: "1.000000",
    });
    const fixed = reviewPurchaseOrderCharges(
      {
        ...supplier,
        freeFreightMinimumNetMicros: null,
      },
      "EUR",
      1_000_000_000n,
    );
    expect(fixed.amounts.freight).toMatchObject({
      freeFromNet: null,
      waived: false,
      appliedFreightNet: "4.210009",
    });
    const free = reviewPurchaseOrderCharges(
      {
        ...supplier,
        freeFreightMinimumNetMicros: 0n,
      },
      "EUR",
      1n,
    );
    expect(free.amounts.freight).toMatchObject({
      freeFromNet: "0.000000",
      waived: true,
      appliedFreightNet: "0.000000",
    });
    const zero = reviewPurchaseOrderCharges(
      {
        ...supplier,
        freightNetMicros: 0n,
        freeFreightMinimumNetMicros: null,
      },
      "EUR",
      1n,
    );
    expect(zero.amounts.freight).toMatchObject({
      net: "0.000000",
      waived: false,
      appliedFreightNet: "0.000000",
    });
  });

  it("holds the wrong currency and requires an authorized current review for configured freight", () => {
    const wrong = reviewPurchaseOrderCharges(supplier, "USD", 200_000_000n);
    expect(wrong.amounts.freight).toMatchObject({
      waived: false,
      appliedFreightNet: null,
    });
    expect(() => requirePurchaseOrderCharges(wrong, 3)).toThrow(
      expect.objectContaining({ code: "PURCHASE_FREIGHT_CURRENCY_MISMATCH" }),
    );
    for (const version of [undefined, 2])
      expect(() => requirePurchaseOrderCharges(wrong, version)).toThrow(
        expect.objectContaining({ code: "PURCHASE_FREIGHT_VERSION_CONFLICT" }),
      );
  });
});
