import { describe, expect, it } from "vitest";
import type { DraftLineFields } from "./order-draft-fields";
import {
  applyOrderPrice,
  automaticOrderPrice,
  hasManualOrderPrice,
  needsOrderPrice,
  orderDraftPriceInput,
  orderDraftPriceKey,
  type DraftOrderPrice,
} from "./order-draft-price";

const header = {
  customerId: "6c8219b3-227d-4cfd-a822-d7c91e10bee9",
  currency: "EUR",
} as const;
const articleId = "a0238658-86c7-445d-b937-93d113110609";
const line: DraftLineFields = {
  id: "9db4b924-9aec-45df-9280-76af82d4df0a",
  source: `article:${articleId}`,
  location: "",
  description: "Synthetic shelf",
  unit: "piece",
  quantity: "1,50",
  unitNet: "",
  taxRate: "19",
  discount: "",
};
const quote: DraftOrderPrice = {
  source: "price_book",
  scope: "group",
  tier: "1",
  on: "2026-12-17",
  unitCode: "piece",
  unitNet: "35.00",
  fingerprint: "a".repeat(64),
  requiresOverride: false,
};

describe("order draft price context", () => {
  it("keeps exact fractional quantities and commercial changes in the quote key", () => {
    expect(orderDraftPriceInput(line)).toMatchObject({
      articleId,
      quantity: "1.5",
      taxBasisPoints: 1900,
    });
    const original = orderDraftPriceKey(header, line);
    expect(orderDraftPriceKey(header, { ...line, quantity: "1.500" })).toBe(
      original,
    );
    expect(
      orderDraftPriceKey(header, { ...line, description: "Customer text" }),
    ).toBe(original);
    expect(orderDraftPriceKey(header, { ...line, unitCode: "crate" })).not.toBe(
      original,
    );
    expect(orderDraftPriceKey({ ...header, currency: "USD" }, line)).not.toBe(
      original,
    );
  });

  it("requests an automatic price only for unpriced or stale automatic lines", () => {
    expect(needsOrderPrice(header, line)).toBe(true);
    const applied = applyOrderPrice(line, {
      key: orderDraftPriceKey(header, line)!,
      quote,
    });
    expect(automaticOrderPrice(applied)).toBe(true);
    expect(needsOrderPrice(header, applied)).toBe(false);
    expect(needsOrderPrice(header, { ...applied, quantity: "10" })).toBe(true);
    expect(
      needsOrderPrice(header, {
        ...applied,
        priceSource: "manual",
        quantity: "10",
      }),
    ).toBe(false);
    expect(needsOrderPrice(header, { ...line, discount: "5" })).toBe(false);
    expect(needsOrderPrice(header, { ...line, unitNet: "25.00" })).toBe(false);
    expect(needsOrderPrice(header, { ...line, priceSource: "manual" })).toBe(false);
  });

  it("preserves pricing entered manually while enabling currency defaults for automatic rows", () => {
    const applied = applyOrderPrice(line, {
      key: orderDraftPriceKey(header, line)!,
      quote,
    });
    expect(hasManualOrderPrice(applied)).toBe(false);
    expect(
      hasManualOrderPrice({
        ...applied,
        priceSource: "manual",
        unitNet: "30.00",
      }),
    ).toBe(true);
    expect(hasManualOrderPrice({ ...line, unitNet: "25.00" })).toBe(true);
    const manual = applyOrderPrice(
      { ...line, discount: "5" },
      {
        key: orderDraftPriceKey(header, { ...line, discount: "5" })!,
        quote: { ...quote, source: "manual", requiresOverride: true },
        overrideReason: "Reviewed contract adjustment",
      },
    );
    expect(manual).toMatchObject({ priceSource: "manual", discount: "5" });
  });
});
