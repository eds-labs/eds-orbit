import { describe, expect, it } from "vitest";
import { allocateShippingTax } from "../src/modules/sales/shipping-tax.ts";

function goods(suffix: string, value: bigint, basisPoints: number) {
  return {
    lineId: "00000000-0000-4000-8000-0000000000" + suffix,
    net: value,
    evidence: {
      countryCode: "DE",
      treatment: "taxable" as const,
      on: "2026-12-30",
      status: "resolved" as const,
      basisPoints,
      rateId: "00000000-0000-4000-8000-0000000000" + suffix,
      classId: "00000000-0000-4000-8000-0000000000" + suffix,
    },
  };
}

describe("Sales freight tax", () => {
  const ordinary = goods("11", 100_000_000n, 1900);
  const reduced = goods("12", 50_000_000n, 700);
  for (const [basis, amount] of [
    ["net", "12"],
    ["gross", "13.80"],
  ] as const) {
    it(`retains the agreed ${basis} and allocates both native tax groups`, () => {
      const result = allocateShippingTax({ currency: "EUR", basis, amount }, [
        ordinary,
        reduced,
      ]);
      expect(result.status).toBe("resolved");
      expect(result.groups).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            net: "8.00",
            tax: "1.52",
            gross: "9.52",
            basisPoints: 1900,
          }),
          expect.objectContaining({
            net: "4.00",
            tax: "0.28",
            gross: "4.28",
            basisPoints: 700,
          }),
        ]),
      );
    });
  }

  it("uses a stable cent distribution and identifies a gross amount the native line rounder cannot produce", () => {
    const price = { currency: "EUR", basis: "net", amount: "12.01" } as const;
    const { groups } = allocateShippingTax(price, [ordinary, reduced]);
    expect(groups).toEqual(
      allocateShippingTax(price, [reduced, ordinary]).groups,
    );
    expect(groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ net: "8.01" }),
        expect.objectContaining({ net: "4.00" }),
      ]),
    );
    expect(
      allocateShippingTax({ currency: "EUR", basis: "gross", amount: "0.03" }, [
        ordinary,
      ]),
    ).toMatchObject({
      status: "review",
      reason: "GROSS_NOT_REPRESENTABLE",
      groups: [],
    });
  });

  it("keeps a missing or pending tax decision in review and preserves resolved exemption evidence", () => {
    const price = { currency: "EUR", basis: "net", amount: "12" } as const;
    expect(
      allocateShippingTax(price, [{ ...ordinary, evidence: undefined }]),
    ).toMatchObject({ status: "review", reason: "TAX_EVIDENCE_REQUIRED" });
    expect(
      allocateShippingTax(price, [
        { ...ordinary, evidence: { ...ordinary.evidence, status: "pending" } },
      ]),
    ).toMatchObject({ status: "review", reason: "TAX_EVIDENCE_REQUIRED" });
    const evidence = {
      ...ordinary.evidence,
      treatment: "intra_community",
      status: "resolved",
      basisPoints: 0,
    } as const;
    expect(
      allocateShippingTax(price, [{ ...ordinary, evidence }]),
    ).toMatchObject({
      status: "resolved",
      groups: [{ gross: "12.00", tax: "0.00", sources: [{ tax: evidence }] }],
    });
  });
});
