import { describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { verifyInvoiceTaxJurisdiction } from "./invoice-tax-jurisdiction.ts";
import {
  assertManagedTaxJurisdiction,
  crossBorderSeller,
  euVatRegistration,
  supportedCrossBorderTreatment,
} from "./cross-border-tax.ts";

describe("ordinary international Sales VAT decisions", () => {
  const ordinary = {
    taxContext: {
      dispatchCountry: "AT",
      countryCode: "DE",
      on: "2026-12-20",
      treatment: "intra_community",
    },
    businessType: "B2B",
    destination: { kind: "delivery", country: "DE" },
  };

  it("only accepts disjoint supported territories for VAT exemptions", () => {
    expect(supportedCrossBorderTreatment(ordinary)).toBe("intra_community");
    expect(
      supportedCrossBorderTreatment({
        ...ordinary,
        destination: { kind: "delivery", country: "CH" },
        taxContext: {
          ...ordinary.taxContext,
          treatment: "export",
          countryCode: "CH",
        },
      }),
    ).toBe("export");
    expect(() =>
      supportedCrossBorderTreatment({
        ...ordinary,
        taxContext: { ...ordinary.taxContext, dispatchCountry: "DE" },
      }),
    ).toThrow("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID");
    expect(() =>
      supportedCrossBorderTreatment({
        ...ordinary,
        taxContext: { ...ordinary.taxContext, dispatchCountry: "CH" },
      }),
    ).toThrow("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID");
    expect(() =>
      supportedCrossBorderTreatment({
        ...ordinary,
        businessType: "B2C",
      }),
    ).toThrow("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID");
  });

  it("recognizes the seller's recorded EU registration independently of its legal address", () => {
    const issuer = {
      legalName: "Synthetic business",
      vatId: "AT U00000002",
      address: { country: "DE", street: "Synthetic street" },
    };
    expect(crossBorderSeller(issuer, "AT")).toEqual({
      legalCountry: "DE",
      vat: { country: "AT", number: "ATU00000002" },
    });
    expect(() => crossBorderSeller(issuer, "DE")).toThrow(
      "SALES_CROSS_BORDER_ISSUER_INVALID",
    );
    expect(() =>
      crossBorderSeller({ ...issuer, vatId: undefined }, "AT"),
    ).toThrow("SALES_CROSS_BORDER_ISSUER_INVALID");
    expect(euVatRegistration("EL000000001")).toEqual({
      country: "GR",
      number: "EL000000001",
    });
    expect(euVatRegistration("GR000000001")).toBeUndefined();
  });

  it("uses domestic jurisdiction and marks reverse charge and OSS-sensitive sales for review", () => {
    const facts = {
      origin: "AT",
      taxCountry: "AT",
      destination: "AT",
      kind: "delivery",
      businessType: "B2B",
    };
    expect(() => assertManagedTaxJurisdiction(facts)).not.toThrow();
    expect(() =>
      assertManagedTaxJurisdiction({ ...facts, taxCountry: "DE" }),
    ).toThrow("SALES_TAX_JURISDICTION_MISMATCH");
    expect(() =>
      assertManagedTaxJurisdiction({
        ...facts,
        destination: "DE",
        kind: "service",
      }),
    ).toThrow("SALES_TAX_REVERSE_CHARGE_UNSUPPORTED");
    expect(() =>
      assertManagedTaxJurisdiction({
        ...facts,
        destination: "DE",
        businessType: "B2C",
      }),
    ).toThrow("SALES_TAX_OSS_REVIEW_REQUIRED");
    expect(() =>
      assertManagedTaxJurisdiction({ ...facts, destination: "CH" }),
    ).toThrow("SALES_TAX_CROSS_BORDER_REVIEW_REQUIRED");
  });
  it("checks a frozen legacy delivery address when no parcel or delivery destination was retained", async () => {
    const tx = {
      financeShipment: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as DbTx;
    const scope = {} as Scope;
    const delivery = {
      id: "legacy",
      directFulfillment: false,
      businessType: "B2C",
    };
    const issuer = {
      businessType: "B2C",
      recipientCountry: "DE",
      immediateSale: false,
      rawIssuer: {
        legalName: "Synthetic company",
        address: { country: "DE", street: "Synthetic street" },
      },
    };
    await expect(
      verifyInvoiceTaxJurisdiction(
        tx,
        scope,
        [{ ...delivery, shippingCountry: "AT", recipientCountry: "DE" }],
        issuer,
      ),
    ).rejects.toThrow("SALES_TAX_OSS_REVIEW_REQUIRED");
    await expect(
      verifyInvoiceTaxJurisdiction(
        tx,
        scope,
        [{ ...delivery, recipientCountry: "AT" }],
        issuer,
      ),
    ).rejects.toThrow("SALES_TAX_OSS_REVIEW_REQUIRED");
    await expect(
      verifyInvoiceTaxJurisdiction(
        tx,
        scope,
        [
          { ...delivery, shippingCountry: "DE", recipientCountry: "AT" },
          { ...delivery, recipientCountry: "ZZ" },
          delivery,
        ],
        issuer,
      ),
    ).resolves.toBeUndefined();
  });
});
