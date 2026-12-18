"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { SalesOrderDraftInput } from "../../../../../packages/schemas/src/sales-order-draft";
import type { DraftLineFields } from "./order-draft-fields";
import type { Localize } from "./offer-suggestions";
import {
  orderDraftPriceKey,
  reviewOrderPrice,
  type DraftOrderPrice,
  type DraftOrderPriceResult,
  type DraftPriceSelection,
} from "./order-draft-price";
import { parsePositionBasisPoints } from "./sales-position-values";

export function orderPriceSourceLabel(price: DraftOrderPrice, L: Localize) {
  const source =
    price.scope === "customer"
      ? L("Kundenpreis", "Customer price")
      : price.scope === "group"
        ? L("Gruppenpreis", "Group price")
        : price.scope === "list"
          ? L("Listenpreis", "List price")
          : price.scope === "standard"
            ? L("Standardpreis", "Standard price")
            : L("Preis aus Preisliste", "Price book price");
  return price.tier && Number(price.tier) > 1
    ? L(`${source} · ab ${price.tier}`, `${source} · from ${price.tier}`)
    : source;
}

export function OrderDraftPriceControl({
  base,
  header,
  line,
  disabled,
  canOverride,
  automaticResult,
  apply,
  L,
}: {
  base: string;
  header: { customerId: string; currency: SalesOrderDraftInput["currency"] };
  line: DraftLineFields;
  disabled: boolean;
  canOverride: boolean;
  automaticResult?: DraftOrderPriceResult | { status: "failed" };
  apply: (selection: DraftPriceSelection) => void;
  L: Localize;
}) {
  return (
    <DraftPriceControl
      currency={header.currency}
      line={line}
      inputKey={orderDraftPriceKey(header, line)}
      requestPrice={(manual, signal) =>
        reviewOrderPrice(base, header, line, manual, signal)
      }
      disabled={disabled}
      canOverride={canOverride}
      automaticResult={automaticResult}
      apply={apply}
      L={L}
    />
  );
}

/** The document supplies its scoped preview request and exact input identity. */
export function DraftPriceControl({
  currency,
  line,
  inputKey,
  requestPrice,
  disabled,
  canOverride,
  automaticResult,
  replaceDiscount = false,
  apply,
  L,
}: {
  currency: string;
  line: { unitNet: string; discount: string };
  inputKey: string | undefined;
  requestPrice: (
    manual: boolean,
    signal: AbortSignal,
  ) => Promise<DraftOrderPriceResult | undefined>;
  disabled: boolean;
  canOverride: boolean;
  automaticResult?: DraftOrderPriceResult | { status: "failed" } | undefined;
  replaceDiscount?: boolean;
  apply: (selection: DraftPriceSelection) => void;
  L: Localize;
}) {
  const [review, setReview] = useState<{
    key: string;
    manual: boolean;
    result?: DraftOrderPriceResult;
  }>();
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  if (!inputKey) return null;

  const reviewKey = (manual: boolean) =>
    `${inputKey}:${manual ? line.unitNet.trim() : "book"}`;
  const current =
    review && review.key === reviewKey(review.manual) ? review : undefined;
  const displayed = current?.result ?? automaticResult;
  const quoted =
    current?.result?.status === "resolved" ? current.result : undefined;
  const hasDiscount = Boolean(
    line.discount.trim() && parsePositionBasisPoints(line.discount) !== 0,
  );
  const unavailable =
    displayed?.status === "conflict"
      ? L(
          "Gültige Preisregeln sind widersprüchlich.",
          "Applicable price rules are in conflict.",
        )
      : displayed?.status === "approval_required"
        ? L(
            "Das Preisangebot erfordert eine Freigabe.",
            "This price requires approval.",
          )
        : displayed?.status === "not_available" ||
            displayed?.status === "failed" ||
            (current && !current.result)
          ? L(
              "Preisermittlung momentan nicht verfügbar.",
              "Pricing is currently unavailable.",
            )
          : displayed?.status === "unresolved"
            ? L(
                "Für diese Position wurde kein Preis gefunden.",
                "No price was found for this line.",
              )
            : undefined;

  async function check(manual: boolean) {
    const key = reviewKey(manual);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setReview(undefined);
    setReason("");
    try {
      const result = await requestPrice(manual, controller.signal);
      if (!controller.signal.aborted) setReview({ key, manual, result });
    } catch {
      if (!controller.signal.aborted) setReview({ key, manual });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div className="work-stack">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || pending || (hasDiscount && !replaceDiscount)}
          onClick={() => void check(false)}
        >
          {L("Aktuellen Preis prüfen", "Review current price")}
        </Button>
        {canOverride && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || pending || !line.unitNet.trim()}
            onClick={() => void check(true)}
          >
            {L("Manuellen Preis prüfen", "Review manual price")}
          </Button>
        )}
      </div>
      {hasDiscount && (
        <small>
          {replaceDiscount
            ? L(
                "Der Listenpreis ersetzt beim Übernehmen den manuellen Rabatt.",
                "Applying the book price replaces the manual discount.",
              )
            : L(
                "Manueller Rabatt bleibt erhalten.",
                "Manual discount is retained.",
              )}
        </small>
      )}
      {pending && (
        <small role="status">
          {L("Preisprüfung läuft …", "Checking price…")}
        </small>
      )}
      {unavailable && <small role="status">{unavailable}</small>}
      {quoted && (
        <div className="work-stack">
          <p role="status">
            {quoted.source === "price_book"
              ? orderPriceSourceLabel(quoted, L)
              : L("Geprüfter manueller Preis", "Reviewed manual price")}
            {" · "}
            {quoted.unitNet} {currency}
          </p>
          {quoted.referenceNet && (
            <small>
              {L("Netto je Basiseinheit", "Net per base unit")}{" "}
              {quoted.referenceNet.net} {currency} / {quoted.referenceNet.unit}
            </small>
          )}
          {quoted.requiresOverride && (
            <label>
              {L("Grund für die Preisabweichung", "Reason for price override")}
              <Input
                value={reason}
                onChange={(event) => setReason(event.currentTarget.value)}
                maxLength={500}
              />
            </label>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              disabled || pending || (quoted.requiresOverride && !reason.trim())
            }
            onClick={() => {
              apply({
                key: inputKey,
                quote: quoted,
                ...(quoted.requiresOverride && {
                  overrideReason: reason.trim(),
                }),
              });
              setReview(undefined);
              setReason("");
            }}
          >
            {quoted.source === "manual"
              ? L("Manuellen Preis übernehmen", "Apply reviewed manual price")
              : L("Preis übernehmen", "Use quoted price")}
          </Button>
        </div>
      )}
    </div>
  );
}
