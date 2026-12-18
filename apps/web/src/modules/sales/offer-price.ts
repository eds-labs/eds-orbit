"use client";

import { api } from "@/lib/api";
import type {
  OrderAppliedPrice,
  OrderDraftPricePreviewInput,
  OrderDraftPricePreviewView,
} from "../../../../../packages/schemas/src/sales-order-draft";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line";
import type { DraftLine } from "./offer-draft";
import { positionQuoteReference } from "./offer-draft";
import type { DraftPriceSelection } from "./order-draft-price";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
} from "./sales-position-values";

export type OfferPriceHeader = (
  { customerId: string } | { companyId: string }
) & {
  currency: string;
};

function offerPriceInput(
  line: DraftLine,
): OrderDraftPricePreviewInput["lines"][number] | undefined {
  const reference = positionQuoteReference({
    ...line,
    unit: line.unit || line.suggestion?.unit,
  });
  const quantity = parsePositionQuantity(line.quantity);
  const taxBasisPoints = parsePositionBasisPoints(line.tax);
  const discountBasisPoints = line.discount.trim()
    ? parsePositionBasisPoints(line.discount)
    : undefined;
  if (
    !("articleId" in reference || "itemId" in reference) ||
    quantity === undefined ||
    !Number.isFinite(taxBasisPoints) ||
    (discountBasisPoints !== undefined && !Number.isFinite(discountBasisPoints))
  )
    return;
  return {
    ...reference,
    quantity,
    taxBasisPoints,
    ...(discountBasisPoints && { discountBasisPoints }),
  };
}

export function offerPriceKey(
  header: OfferPriceHeader | undefined,
  line: DraftLine,
) {
  const input = offerPriceInput(line);
  if (!header || !input || !salesCurrencies.safeParse(header.currency).success)
    return;
  return JSON.stringify([header, input]);
}

export type RecordedOfferPrice = { key: string; price: OrderAppliedPrice };

export function recordedOfferPrice(
  header: OfferPriceHeader,
  line: DraftLine,
  price: OrderAppliedPrice | undefined,
): RecordedOfferPrice | undefined {
  const key = offerPriceKey(header, line);
  if (price && key) return { key, price };
}

export function applyOfferPrice(
  header: OfferPriceHeader,
  line: DraftLine,
  selection: DraftPriceSelection,
): DraftLine {
  const manual = selection.quote.source === "manual";
  const applied = {
    ...line,
    unitNet: selection.quote.unitNet,
    priceSource: manual ? "manual" : undefined,
    ...(!manual && { discount: "", discountChanged: true }),
  } satisfies DraftLine;
  const key = offerPriceKey(header, applied);
  return key ? { ...applied, selectedPrice: { ...selection, key } } : line;
}

export function offerPriceSelection(
  header: OfferPriceHeader | undefined,
  line: DraftLine,
) {
  const selected = line.selectedPrice;
  if (
    !selected ||
    selected.key !== offerPriceKey(header, line) ||
    selected.quote.unitNet !== line.unitNet
  )
    return;
  return {
    fingerprint: selected.quote.fingerprint,
    source: selected.quote.source,
    ...(selected.overrideReason && { overrideReason: selected.overrideReason }),
  };
}

export async function reviewOfferPrice(
  base: string,
  header: OfferPriceHeader,
  line: DraftLine,
  manual: boolean,
  signal: AbortSignal,
) {
  const input = offerPriceInput(manual ? line : { ...line, discount: "" });
  if (!input) return;
  const response = await api<OrderDraftPricePreviewView>(
    `${base}/offers/price-preview`,
    {
      method: "POST",
      body: JSON.stringify({
        ...header,
        lines: [
          {
            ...input,
            ...(manual && { manualUnitNet: line.unitNet.trim() }),
          },
        ],
      }),
      signal,
    },
  );
  return response.lines.find(({ id }) => id === input.id);
}
