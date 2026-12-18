import { describe, expect, it } from "vitest";
import type { OrderAppliedPrice } from "../../../../../packages/schemas/src/sales-order-draft";
import { manual, offerPositionTerms } from "./offer-draft";
import {
  applyOfferPrice,
  offerPriceKey,
  offerPriceSelection,
  recordedOfferPrice,
} from "./offer-price";

const header = {
  companyId: "0a095ed0-0d65-48fe-9ca4-cbc662b7123a",
  currency: "EUR",
};
const line = {
  ...manual("sample"),
  id: "c4fbc89a-31f2-4dfa-950e-5ecfeb694333",
  source: "article:8799a86d-c87b-48c6-bc36-817758a2af37",
  quantity: "1,5",
  tax: "19",
  unit: "piece",
};
const quote = {
  source: "price_book",
  scope: "list",
  tier: null,
  on: "2026-12-18",
  unitCode: "piece",
  unitNet: "85.00",
  fingerprint: "a".repeat(64),
  requiresOverride: false,
} satisfies OrderAppliedPrice;

describe("offer draft price review", () => {
  it("keeps the selection for descriptive changes and invalidates commercial changes", () => {
    const key = offerPriceKey(header, line)!;
    const applied = applyOfferPrice(header, line, { key, quote });
    expect(
      offerPriceSelection(header, {
        ...applied,
        description: "Updated wording",
        quantity: "1.500",
      }),
    ).toEqual({ fingerprint: quote.fingerprint, source: "price_book" });
    for (const change of [
      { quantity: "2" },
      { tax: "7" },
      { unitCode: "carton" },
      { unitNet: "90.00" },
    ]) {
      expect(
        offerPriceSelection(header, { ...applied, ...change }),
      ).toBeUndefined();
    }
    expect(
      offerPriceSelection({ ...header, currency: "CHF" }, applied),
    ).toBeUndefined();
    expect(
      offerPriceSelection(
        { customerId: header.companyId, currency: "EUR" },
        applied,
      ),
    ).toBeUndefined();
  });

  it("binds a quoted price to the line after replacing its manual discount", () => {
    const discounted = { ...line, discount: "10", discountChanged: true };
    const applied = applyOfferPrice(header, discounted, {
      key: offerPriceKey(header, discounted)!,
      quote,
    });
    expect(applied).toMatchObject({ discount: "", discountChanged: true });
    expect(offerPositionTerms(applied, 2)).toMatchObject({ discountBasisPoints: 0 });
    expect(offerPriceSelection(header, applied)).toEqual({
      fingerprint: quote.fingerprint,
      source: "price_book",
    });
  });

  it("keeps saved book evidence separate from a new selection and carries a required manual reason", () => {
    expect(recordedOfferPrice(header, line, quote)?.price).toEqual(quote);
    expect(offerPriceSelection(header, line)).toBeUndefined();

    const discounted = { ...line, discount: "5" };
    const manualQuote = applyOfferPrice(header, discounted, {
      key: offerPriceKey(header, discounted)!,
      quote: { ...quote, source: "manual", requiresOverride: true },
      overrideReason: "Approved contract terms",
    });
    expect(manualQuote).toMatchObject({ priceSource: "manual", discount: "5" });
    expect(offerPriceSelection(header, manualQuote)).toMatchObject({
      source: "manual",
      overrideReason: "Approved contract terms",
    });
  });
});
