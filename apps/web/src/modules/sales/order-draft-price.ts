"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type {
  OrderDraftPricePreviewInput,
  OrderDraftPricePreviewView,
} from "../../../../../packages/schemas/src/sales-order-draft";
import type { DraftLineFields } from "./order-draft-fields";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
} from "./sales-position-values";

export type DraftOrderPriceResult = OrderDraftPricePreviewView["lines"][number];
export type DraftOrderPrice = Omit<
  Extract<DraftOrderPriceResult, { status: "resolved" }>,
  "id" | "status"
>;

export type DraftPriceSelection = {
  key: string;
  quote: DraftOrderPrice;
  overrideReason?: string;
};

type PriceHeader = Pick<OrderDraftPricePreviewInput, "customerId" | "currency">;

export function orderDraftPriceInput(line: DraftLineFields) {
  const [kind, id] = line.source.split(":");
  const quantity = parsePositionQuantity(line.quantity);
  const taxBasisPoints = parsePositionBasisPoints(line.taxRate);
  const discountBasisPoints = line.discount.trim()
    ? parsePositionBasisPoints(line.discount)
    : undefined;
  if (
    !id ||
    quantity === undefined ||
    !Number.isFinite(taxBasisPoints) ||
    (discountBasisPoints !== undefined && !Number.isFinite(discountBasisPoints))
  )
    return;
  const reference =
    kind === "stock"
      ? { itemId: id }
      : kind === "article" || kind === "bundle"
        ? {
            articleId: id,
            ...(line.location && { setLocation: line.location }),
          }
        : undefined;
  if (!reference) return;
  return {
    id: line.id,
    ...reference,
    ...(line.unit && { unit: line.unit }),
    ...(line.unitCode && { unitCode: line.unitCode }),
    quantity,
    taxBasisPoints,
    ...(discountBasisPoints && { discountBasisPoints }),
  };
}

export function orderDraftPriceKey(header: PriceHeader, line: DraftLineFields) {
  const input = orderDraftPriceInput(line);
  if (header.customerId && input)
    return JSON.stringify([header.customerId, header.currency, input]);
}

export function automaticOrderPrice(line: DraftLineFields) {
  return (
    line.priceSource !== "manual" &&
    (line.selectedPrice?.quote.source ?? line.appliedPrice?.source) ===
      "price_book"
  );
}

export function hasManualOrderPrice(line: DraftLineFields) {
  return Boolean(line.unitNet.trim()) && !automaticOrderPrice(line);
}

export function needsOrderPrice(header: PriceHeader, line: DraftLineFields) {
  const key = orderDraftPriceKey(header, line);
  return Boolean(
    key &&
    line.priceKey !== key &&
    line.priceSource !== "manual" &&
    !hasManualOrderPrice(line) &&
    !(line.discount.trim() && parsePositionBasisPoints(line.discount) !== 0),
  );
}

export function applyOrderPrice(
  line: DraftLineFields,
  selection: DraftPriceSelection,
): DraftLineFields {
  return {
    ...line,
    unitNet: selection.quote.unitNet,
    priceSource: selection.quote.source === "manual" ? "manual" : undefined,
    priceKey: selection.key,
    selectedPrice: selection,
  };
}

type PriceRequest = ReturnType<typeof orderDraftPriceInput>;
type PriceResult = DraftOrderPriceResult | { status: "failed" };

async function previewOrderPrices(
  base: string,
  header: PriceHeader,
  lines: Array<NonNullable<PriceRequest> & { manualUnitNet?: string }>,
  signal?: AbortSignal,
) {
  return api<OrderDraftPricePreviewView>(`${base}/order-drafts/price-preview`, {
    method: "POST",
    signal,
    body: JSON.stringify({ ...header, lines }),
  });
}

export async function reviewOrderPrice(
  base: string,
  header: PriceHeader,
  line: DraftLineFields,
  manual: boolean,
  signal?: AbortSignal,
) {
  const input = orderDraftPriceInput(line);
  if (!header.customerId || !input) return;
  const { lines } = await previewOrderPrices(
    base,
    header,
    [
      {
        ...input,
        ...(manual && { manualUnitNet: line.unitNet.trim() }),
      },
    ],
    signal,
  );
  return lines[0];
}

type PriceLookup = { key: string; value: PriceResult };

export function useOrderDraftPrices({
  base,
  header,
  lines,
  enabled,
  apply,
}: {
  base: string;
  header: PriceHeader;
  lines: DraftLineFields[];
  enabled: boolean;
  apply: (prices: ReadonlyMap<string, DraftPriceSelection>) => void;
}) {
  const [lookups, setLookups] = useState<Record<string, PriceLookup>>({});
  const latestApply = useRef(apply);
  latestApply.current = apply;
  const request = enabled
    ? lines.flatMap((line) => {
        const key = orderDraftPriceKey(header, line);
        const input = orderDraftPriceInput(line);
        return key &&
          input &&
          needsOrderPrice(header, line) &&
          lookups[line.id]?.key !== key
          ? [{ ...input, key }]
          : [];
      })
    : [];
  const requestKey = request.length
    ? JSON.stringify({ header, lines: request })
    : "";
  useEffect(() => {
    if (!requestKey) return;
    const { header, lines } = JSON.parse(requestKey) as {
      header: PriceHeader;
      lines: Array<NonNullable<PriceRequest> & { key: string }>;
    };
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const prices = new Map<string, DraftPriceSelection>();
      const entries: Record<string, PriceLookup> = {};
      for (let index = 0; index < lines.length; index += 50) {
        const batch = lines.slice(index, index + 50);
        try {
          const response = await previewOrderPrices(
            base,
            header,
            batch.map(({ key: _key, ...input }) => input),
            controller.signal,
          );
          const result = new Map(
            response.lines.map((value) => [value.id, value]),
          );
          for (const { id, key } of batch) {
            const quote = result.get(id);
            entries[id] = { key, value: quote ?? { status: "failed" } };
            if (quote?.status === "resolved") prices.set(id, { key, quote });
          }
        } catch {
          if (controller.signal.aborted) return;
          for (const { id, key } of batch)
            entries[id] = { key, value: { status: "failed" } };
        }
      }
      if (controller.signal.aborted) return;
      if (prices.size) latestApply.current(prices);
      setLookups((previous) => ({ ...previous, ...entries }));
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [base, requestKey]);
  return {
    pending: request.length > 0,
    result(line: DraftLineFields) {
      const lookup = lookups[line.id];
      return lookup?.key === orderDraftPriceKey(header, line)
        ? lookup?.value
        : undefined;
    },
  };
}
