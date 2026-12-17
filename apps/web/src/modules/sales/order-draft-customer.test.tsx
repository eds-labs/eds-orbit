import { describe, expect, it } from "vitest";
import {
  applyDraftCustomerDefaults,
  draftCustomerValues,
  patchDraftCustomerTerms,
  serializeDraftCustomerTerms,
} from "./order-draft-customer";
import type { SalesOrderDraftCustomerDefaults } from "../../../../../packages/schemas/src/sales-order-draft";

const billing = {
  street: "Billing Lane",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};
const shipping = {
  street: "Inbound Way",
  postalCode: "51063",
  city: "Köln",
  countryCode: "DE",
};
const term = {
  kind: "term",
  id: "7065b381-c147-44cf-8af1-f4f1d81ff856",
  code: "NET30",
  name: "Net 30",
  version: 1,
  on: "2026-12-17",
  validFrom: null,
  validUntil: null,
  dueDays: 30,
  discount: null,
} as const;
const proposed: SalesOrderDraftCustomerDefaults = {
  address: billing,
  currency: "USD",
  terms: {
    shippingAddress: shipping,
    contentLanguage: "en",
    paymentConditions: { term },
    deliveryDetails: {
      deliveryTerms: "Bay 2",
      dispatchInstructions: "Call receiving",
    },
  },
};

describe("order customer values", () => {
  it("copies only offered document data and keeps the separate delivery address", () => {
    const values = applyDraftCustomerDefaults(
      draftCustomerValues(),
      proposed,
      [],
      false,
      false,
    );
    expect(values).toMatchObject({
      address: billing,
      currency: "USD",
      shippingAddress: shipping,
    });
    expect(serializeDraftCustomerTerms(values)).toMatchObject({
      shippingAddress: shipping,
      contentLanguage: "en",
      paymentTermId: term.id,
      deliveryDetails: {
        deliveryTerms: "Bay 2",
        dispatchInstructions: "Call receiving",
      },
    });
  });

  it("keeps edited values and entered amounts when the customer changes", () => {
    const initial = {
      ...draftCustomerValues(billing),
      shippingAddress: "billing" as const,
      lines: [{ unitNet: "50.00" }],
    };
    const automatic = applyDraftCustomerDefaults(
      initial,
      proposed,
      ["shippingAddress"],
      true,
      false,
    );
    const explicit = applyDraftCustomerDefaults(
      initial,
      proposed,
      ["shippingAddress"],
      true,
      true,
    );
    expect(automatic).toMatchObject({
      shippingAddress: "billing",
      currency: "EUR",
      lines: initial.lines,
    });
    expect(explicit).toMatchObject({
      shippingAddress: shipping,
      currency: "EUR",
      lines: initial.lines,
    });
  });

  it("clears old automatic defaults for a buyer without defaults while keeping explicitly entered addresses", () => {
    const current = draftCustomerValues(billing, "USD", proposed.terms);
    const next = applyDraftCustomerDefaults(
      current,
      { terms: {} },
      ["address"],
      false,
      false,
    );
    expect(next).toMatchObject({
      address: billing,
      shippingAddress: null,
      currency: "EUR",
      paymentTerm: null,
    });
    expect(
      applyDraftCustomerDefaults(current, { terms: {} }, [], false, true),
    ).toEqual(current);
  });

  it("sends separate sparse clears and never echoes unchanged values", () => {
    const before = serializeDraftCustomerTerms(
      draftCustomerValues(billing, "USD", proposed.terms),
    );
    expect(patchDraftCustomerTerms(before, before, false)).toEqual({});
    expect(patchDraftCustomerTerms(before, before, true)).toEqual({
      refreshPaymentConditions: true,
    });
    expect(
      patchDraftCustomerTerms(
        {
          ...before,
          shippingAddress: "billing",
          paymentTermId: undefined,
          deliveryDetails: {
            ...before.deliveryDetails,
            dispatchInstructions: null,
          },
        },
        before,
        false,
      ),
    ).toEqual({
      shippingAddress: "billing",
      paymentTermId: null,
      deliveryDetails: { dispatchInstructions: null },
    });
  });
});
