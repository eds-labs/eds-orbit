import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  assertAutomaticDocumentTaxRoute,
  assertDocumentTaxReady,
  automaticDocumentTaxContext,
  resolveDocumentTaxes,
} from "./document-tax.ts";
import { salesLineTotals } from "./line-amounts.ts";

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(),
  classRate: vi.fn(),
  goods: vi.fn(),
  exempt: vi.fn(),
}));
vi.mock("../inventory/contract.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../inventory/contract.ts")>()),
  assertOfferReferences: mocks.goods,
  salesPricingArticles: mocks.catalog,
  resolveTaxClassRate: mocks.classRate,
}));
vi.mock("./cross-border-tax.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cross-border-tax.ts")>()),
  previewExemptSalesTax: mocks.exempt,
}));

const tx = {} as DbTx;
const scope = {} as Scope;
const catalogLine = { articleId: "article", taxBasisPoints: 123 };
const input = {
  partnerId: "partner",
  businessType: "B2B" as const,
  taxContext: { countryCode: "DE", on: "2026-12-20" },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.catalog.mockResolvedValue([{ taxClassId: "class" }]);
  mocks.classRate.mockImplementation(async (_tx, _scope, { countryCode }) => ({
    taxClassId: "class",
    rateId: countryCode,
    basisPoints: countryCode === "DE" ? 1900 : 2000,
  }));
  mocks.goods.mockResolvedValue(["stock"]);
  mocks.exempt.mockResolvedValue({ status: "pending" });
});

describe("Sales VAT decision", () => {
  it.each([
    ["AT", "B2B", "taxable"],
    ["DE", "B2B", "intra_community"],
    ["DE", "B2C", "taxable"],
    ["CH", "B2C", "export"],
  ])("derives the VAT treatment for an Austrian dispatch to %s (%s)",
    async (country, businessType, treatment) => {
      const sender = {
        logisticsShippingMethod: { findFirst: vi.fn().mockResolvedValue({ senderProfileId: "sender" }) },
        logisticsSenderProfile: { findFirst: vi.fn().mockResolvedValue({ address: { country: "AT" } }) },
      };
      const context = await automaticDocumentTaxContext(
        sender as unknown as DbTx, scope, { country, kind: "delivery" }, businessType, "method",
      );
      expect(context).toMatchObject({ automatic: true, countryCode: country, dispatchCountry: "AT", treatment });
    });

  it("requires review when release changes the dispatch country or converts an exemption to pickup", async () => {
    const senderCountry = vi.fn().mockResolvedValue({ address: { country: "AT" } });
    const sender = {
      logisticsShippingMethod: { findFirst: vi.fn().mockResolvedValue({ senderProfileId: "sender" }) },
      logisticsSenderProfile: { findFirst: senderCountry },
    } as unknown as DbTx;
    const saved = {
      automatic: true as const, countryCode: "DE", dispatchCountry: "AT",
      treatment: "intra_community" as const, on: "2026-01-01",
    };
    await expect(assertAutomaticDocumentTaxRoute(
      sender, scope, saved, { country: "DE", kind: "delivery" }, "B2B", "method",
    )).resolves.toBeUndefined();
    await expect(assertAutomaticDocumentTaxRoute(
      sender, scope, saved, { country: "DE", kind: "pickup" }, "B2B", "method",
    )).rejects.toThrow("SALES_TAX_REVIEW_REQUIRED");
    senderCountry.mockResolvedValue({ address: { country: "DE" } });
    await expect(assertAutomaticDocumentTaxRoute(
      sender, scope, saved, { country: "DE", kind: "delivery" }, "B2B", "method",
    )).rejects.toThrow("SALES_TAX_REVIEW_REQUIRED");
  });

  it("preserves the amount for an unclassified line but blocks release", async () => {
    const lines = await resolveDocumentTaxes(tx, scope, {
      ...input, taxContext: { ...input.taxContext, automatic: true },
    }, [{ taxBasisPoints: 700 }]);
    expect(lines[0]?.taxBasisPoints).toBe(700);
    expect(() => assertDocumentTaxReady(lines)).toThrow("SALES_TAX_RATE_MISSING");
  });

  it.each([
    ["DE", "119.00"],
    ["AT", "120.00"],
  ])(
    "resolves %s by class and confirms the existing money calculation",
    async (countryCode, gross) => {
      const [line] = await resolveDocumentTaxes(
        tx,
        scope,
        {
          ...input,
          taxContext: { ...input.taxContext, countryCode },
        },
        [{ ...catalogLine, unitNet: "100.00", quantity: 1 }],
      );
      expect(line?.taxEvidence).toMatchObject({
        rateId: countryCode,
        classId: "class",
        status: "resolved",
        on: input.taxContext.on,
      });
      expect(
        salesLineTotals({ currency: "EUR", lines: [line!] }).totals.gross,
      ).toBe(gross);
    },
  );

  it("retains manual and legacy amounts and requires a review for missing or changed country rates", async () => {
    const [legacy] = await resolveDocumentTaxes(
      tx,
      scope,
      { ...input, taxContext: undefined },
      [catalogLine],
    );
    expect(legacy?.taxBasisPoints).toBe(123);
    const [manual] = await resolveDocumentTaxes(tx, scope, input, [
      { taxBasisPoints: 700 },
    ]);
    expect(manual?.taxBasisPoints).toBe(700);
    const confirmed = await resolveDocumentTaxes(tx, scope, input, [
      catalogLine,
    ]);
    mocks.classRate.mockResolvedValueOnce(null);
    const missing = await resolveDocumentTaxes(tx, scope, input, [catalogLine]);
    expect(missing[0]?.taxBasisPoints).toBe(123);
    expect(() => assertDocumentTaxReady(missing)).toThrow(
      "SALES_TAX_RATE_MISSING",
    );
    const updated = await resolveDocumentTaxes(
      tx,
      scope,
      {
        ...input,
        taxContext: { ...input.taxContext, countryCode: "AT" },
      },
      [catalogLine],
    );
    expect(() => assertDocumentTaxReady(confirmed, updated)).toThrow(
      "SALES_TAX_REVIEW_REQUIRED",
    );
  });

  it("quotes exemption only provisionally for goods and blocks EU B2B without a VAT ID", async () => {
    const exempt = {
      ...input,
      taxContext: {
        ...input.taxContext,
        countryCode: "AT",
        treatment: "intra_community" as const,
        dispatchCountry: "DE",
      },
    };
    const pending = await resolveDocumentTaxes(tx, scope, exempt, [
      catalogLine,
    ]);
    expect(pending[0]).toMatchObject({
      taxBasisPoints: 0,
      taxEvidence: { status: "pending" },
    });
    mocks.exempt.mockResolvedValueOnce({ status: "missing" });
    const missing = await resolveDocumentTaxes(tx, scope, exempt, [
      catalogLine,
    ]);
    expect(missing[0]?.taxBasisPoints).toBe(123);
    expect(() => assertDocumentTaxReady(missing)).toThrow(
      "SALES_TAX_EXEMPT_VAT_ID_REQUIRED",
    );
    await expect(
      resolveDocumentTaxes(tx, scope, exempt, [
        catalogLine,
        { taxBasisPoints: 1900 },
      ]),
    ).rejects.toThrow("SALES_TAX_EXEMPT_GOODS_REQUIRED");
  });
});
