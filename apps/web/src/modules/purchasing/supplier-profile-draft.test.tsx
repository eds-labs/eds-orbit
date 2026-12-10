import { describe, expect, it } from "vitest";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";
import { supplierDraftPatch } from "./supplier-profile-draft";

const supplier: Supplier = {
  id: "77993e00-ccb6-4cf6-8271-e8d6a0dbabe2",
  partnerId: "bc4bdb2a-0d71-4aae-b35e-c8267f3b6623",
  name: "Synthetic supplier",
  number: 42,
  groupId: null,
  groupName: null,
  ownCustomerNumber: "000124",
  legalForm: null,
  website: null,
  defaultLeadTimeDays: null,
  defaultPurchaseCurrency: "EUR",
  defaultPaymentTermId: "d3fc4515-95bb-40ad-a51d-523115c92e37",
  defaultPaymentMethodId: null,
  active: true,
  version: 5,
};

describe("supplier profile draft", () => {
  it("uses the original supplier version and only writes changed profile values", () => {
    expect(
      supplierDraftPatch({
        basis: supplier,
        changes: { ownCustomerNumber: " 000001 ", defaultLeadTimeDays: "0" },
      }),
    ).toEqual({
      patch: {
        version: 5,
        ownCustomerNumber: "000001",
        defaultLeadTimeDays: 0,
      },
    });
  });
  it("preserves explicit clears and discards a normalized no-op", () => {
    expect(
      supplierDraftPatch({
        basis: supplier,
        changes: { defaultPaymentTermId: null },
      }),
    ).toEqual({
      patch: { version: 5, defaultPaymentTermId: null },
    });
    expect(
      supplierDraftPatch({
        basis: supplier,
        changes: { ownCustomerNumber: " 000124 " },
      }),
    ).toEqual({ patch: null });
  });
  it("names the field that needs correction for invalid values", () => {
    expect(
      supplierDraftPatch({
        basis: supplier,
        changes: { website: "https://user:pass@example.com" },
      }),
    ).toEqual({ issue: "website" });
    expect(
      supplierDraftPatch({
        basis: supplier,
        changes: { defaultLeadTimeDays: "1.5" },
      }),
    ).toEqual({ issue: "defaultLeadTimeDays" });
  });
});
