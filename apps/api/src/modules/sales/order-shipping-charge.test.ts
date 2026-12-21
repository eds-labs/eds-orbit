import { describe, expect, it, vi } from "vitest";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { resolveOrderShippingCharge } from "./order-shipping-charge.ts";

const scope = {
  projectId: "project",
  workspaceId: "workspace",
  userId: "user",
  role: "owner",
} as const;
const goods = { taxBasisPoints: 1900, quantity: 1, unitNet: "50.00" };

function method(
  overrides: {
    type?: string;
    baseCurrency?: string;
    baseAmount?: Prisma.Decimal;
    taxClassId?: string;
  } = {},
) {
  const findFirst = vi.fn().mockResolvedValue({
    type: "standard",
    baseAmount: new Prisma.Decimal(5),
    baseCurrency: "EUR",
    taxClassId: null,
    ...overrides,
  });
  const findRate = vi.fn();
  const tx = {
    logisticsShippingMethod: { findFirst },
    erpTaxClassRate: { findFirst: findRate },
  } as unknown as DbTx;
  return { tx, findFirst, findRate };
}

describe("order shipping charges", () => {
  it("adds a scoped 5 EUR Standard charge at the resolved goods rate", async () => {
    const { tx, findFirst } = method();
    const taxEvidence = {
      status: "resolved",
      treatment: "taxable",
      countryCode: "DE",
      on: "2026-12-21",
      basisPoints: 1900,
    } as const;
    const shippingCharge = await resolveOrderShippingCharge(tx, scope, {
      methodId: "standard",
      currency: "EUR",
      taxContext: { countryCode: "DE", on: "2026-12-21" },
      lines: [{ ...goods, taxEvidence }],
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          id: "standard",
          active: true,
        },
      }),
    );
    expect(shippingCharge?.taxEvidence).toEqual(taxEvidence);
    expect(
      salesLineTotals({ currency: "EUR", lines: [goods], shippingCharge }),
    ).toMatchObject({
      shipping: {
        net: "5.00",
        tax: "0.95",
        gross: "5.95",
        taxBasisPoints: 1900,
      },
      totals: { net: "55.00", tax: "10.45", gross: "65.45" },
    });
  });

  it("uses the configured shipping class in the order's tax jurisdiction", async () => {
    const { tx, findRate } = method({ taxClassId: "shipping-class" });
    findRate.mockResolvedValue({
      id: "rate",
      countryCode: "DE",
      basisPoints: 1900,
      effectiveFrom: new Date("2026-01-01"),
      createdAt: new Date("2026-01-01"),
      sourceUrl: null,
      sourceCheckedOn: null,
    });
    const on = "2026-12-21";
    const charge = await resolveOrderShippingCharge(tx, scope, {
      methodId: "method",
      currency: "EUR",
      taxContext: { countryCode: "DE", on },
      lines: [goods, { taxBasisPoints: 700 }],
    });
    expect(findRate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          taxClassId: "shipping-class",
          countryCode: "DE",
        }),
      }),
    );
    expect(charge).toMatchObject({
      unitNet: "5.00",
      taxBasisPoints: 1900,
      taxEvidence: {
        status: "resolved",
        classId: "shipping-class",
        rateId: "rate",
        on,
      },
    });
  });

  it("does not charge for pickup, zero-priced methods, or a cleared selection", async () => {
    for (const { tx } of [
      method({ type: "pickup" }),
      method({ baseAmount: new Prisma.Decimal(0) }),
    ]) {
      await expect(
        resolveOrderShippingCharge(tx, scope, {
          methodId: "method",
          currency: "EUR",
          lines: [goods],
        }),
      ).resolves.toBeUndefined();
    }
    const { tx, findFirst } = method();
    await expect(
      resolveOrderShippingCharge(tx, scope, {
        methodId: null,
        currency: "EUR",
        lines: [goods],
      }),
    ).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("does not guess at mixed VAT rates or exchange currencies", async () => {
    await expect(
      resolveOrderShippingCharge(method().tx, scope, {
        methodId: "method",
        currency: "EUR",
        lines: [goods, { taxBasisPoints: 700 }],
      }),
    ).rejects.toMatchObject({ code: "SALES_SHIPPING_TAX_UNRESOLVED" });
    await expect(
      resolveOrderShippingCharge(method().tx, scope, {
        methodId: "method",
        currency: "CHF",
        lines: [goods],
      }),
    ).rejects.toMatchObject({ code: "SALES_SHIPPING_CURRENCY_MISMATCH" });
  });
});
