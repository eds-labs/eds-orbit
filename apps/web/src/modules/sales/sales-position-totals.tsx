"use client";

import { ApiError, request } from "@orbit/api-client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { taxDocumentMessage } from "./document-tax-fields";
import type { Locale } from "@/lib/i18n";
import type {
  SalesLineTotalsInput,
  SalesLineTotalsView,
} from "../../../../../packages/schemas/src/sales-line";

const labels = {
  de: {
    title: "Belegsummen",
    empty: "Vervollständige die Positionswerte, um die Summen anzuzeigen.",
    pending: "Summen werden berechnet …",
    unavailable: "Summen konnten nicht berechnet werden.",
    invalidDiscount:
      "Senke den Rabatt. Der rabattierte Nettostückpreis muss größer als null bleiben.",
    retry: "Erneut versuchen",
    shipping: "Versand netto",
    shippingTax: "Versand-USt.",
    discount: "Rabatt",
    net: "Netto",
    tax: "Steuer",
    gross: "Brutto",
  },
  en: {
    title: "Document totals",
    empty: "Complete the line values to display totals.",
    pending: "Calculating totals…",
    unavailable: "Could not calculate totals.",
    invalidDiscount:
      "Reduce the discount. The discounted net unit price must remain positive.",
    retry: "Try again",
    shipping: "Shipping net",
    shippingTax: "Shipping VAT",
    discount: "Discount",
    net: "Net total",
    tax: "Tax",
    gross: "Gross total",
  },
};

const totalKeys = ["discount", "net", "tax", "gross"] as const;

export function useSalesPositionQuote(
  base: string,
  input: SalesLineTotalsInput | null,
) {
  const body = input ? JSON.stringify(input) : null;
  const [revision, retry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    value: SalesLineTotalsView | null;
    errorCode?: string;
  }>();
  const key = JSON.stringify([base, body, revision]);
  const current = result?.key === key ? result : null;
  const quote = current?.value;

  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // This POST is a calculation only. It must not emit workspace write events.
      void request<SalesLineTotalsView>(`/api${base}/line-totals`, {
        method: "POST",
        body,
        signal: controller.signal,
      }).then(
        (value) => {
          if (!controller.signal.aborted) setResult({ key, value });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            setResult({
              key,
              value: null,
              errorCode: error instanceof ApiError ? error.code : undefined,
            });
          }
        },
      );
    }, 140);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [base, body, key]);

  return {
    quote,
    current,
    hasInput: Boolean(input),
    retry: () => retry((previous) => previous + 1),
  };
}

export function salesUnitError(code: string | undefined, locale: Locale) {
  switch (code) {
    case "NONREPRESENTABLE_INTEGER_BASE_QUANTITY":
      return locale === "de"
        ? "Die Menge muss sich exakt in eine ganze Basismenge umrechnen lassen."
        : "The quantity must convert exactly to a whole base quantity.";
    case "SALES_UNIT_NOT_ALLOWED":
    case "SALES_LINE_UNIT_MISMATCH":
      return locale === "de"
        ? "Diese Verkaufseinheit ist für die Position nicht verfügbar."
        : "This sales unit is unavailable for the line.";
  }
}

export function SalesPositionQuantityError({
  code,
  locale,
}: {
  code?: string;
  locale: Locale;
}) {
  const error = salesUnitError(code, locale);
  return error ? (
    <p role="status" className="text-ods-label text-ods-danger">
      {error}
    </p>
  ) : null;
}

export function SalesPositionTotals({
  calculation,
  locale,
  compact = false,
  primary = false,
}: {
  calculation: ReturnType<typeof useSalesPositionQuote>;
  locale: Locale;
  compact?: boolean;
  primary?: boolean;
}) {
  const { quote, current, hasInput, retry } = calculation;
  const copy = labels[locale];
  const totals = (quote || compact) && (
    <SalesPositionTotalsValues
      values={quote ? { ...quote.totals, currency: quote.currency } : undefined}
      shipping={quote?.shipping}
      locale={locale}
      compact={compact}
      primary={primary}
    />
  );
  if (compact && !primary) return totals;

  const shippingError = current?.errorCode?.startsWith("SALES_SHIPPING_")
    ? taxDocumentMessage(current.errorCode, (de, en) => locale === "de" ? de : en)
    : undefined;
  const quantityError = salesUnitError(current?.errorCode, locale);
  return (
    <section
      className={compact ? "grid min-w-0 gap-ods-4" : "work-stack min-w-0"}
      aria-label={copy.title}
      data-position-summary={compact ? "" : undefined}
      data-testid="sales-document-totals"
      aria-live="polite"
      aria-busy={hasInput && !current}
    >
      {totals}
      {!quote && (shippingError ? <p role="status">{shippingError}</p> : current?.errorCode === "PRICE_DISCOUNT_INVALID" ? (
        <p role="status">{copy.invalidDiscount}</p>
      ) : quantityError ? null : current ? (
        <div className="flex flex-wrap items-center gap-ods-8">
          <p role="status">{copy.unavailable}</p>
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            {copy.retry}
          </Button>
        </div>
      ) : (
        <p role="status" className={compact ? "sr-only" : "text-ods-label text-ods-muted-text"}>
          {hasInput ? copy.pending : copy.empty}
        </p>
      ))}
    </section>
  );
}


type TotalValues = Partial<SalesLineTotalsView["totals"]> & { currency: string };

function SalesPositionTotalsValues({ values, shipping, locale, compact, primary }: {
  values?: TotalValues;
  shipping?: SalesLineTotalsView["shipping"];
  locale: Locale;
  compact: boolean;
  primary: boolean;
}) {
  const copy = labels[locale];
  const keys = compact && !primary ? totalKeys.slice(1) : totalKeys;
  return (
    <dl
      className={
        compact
          ? "flex min-w-0 flex-wrap gap-x-ods-12 gap-y-ods-4 text-ods-label tabular-nums"
          : "grid min-w-0 grid-cols-2 gap-ods-12 sm:grid-cols-4"
      }
      data-position-summary={compact && !primary ? "" : undefined}
      aria-label={compact && !primary ? copy.title : undefined}
    >
      {shipping && (
        <div className="flex flex-wrap items-baseline gap-x-ods-4">
          <dt className="text-ods-label text-ods-muted-text">{copy.shipping}</dt>
          <dd className="[font-weight:var(--ods-weight-semibold)]" data-testid="sales-total-shipping">
            {shipping.net} {values?.currency}
          </dd>
          <dt className="text-ods-label text-ods-muted-text">{copy.shippingTax}</dt>
          <dd className="[font-weight:var(--ods-weight-semibold)]" data-testid="sales-total-shipping-tax">
            {shipping.tax} {values?.currency}
          </dd>
        </div>
      )}
      {keys.map((total) => (
        <div
          className={compact ? "flex flex-wrap items-baseline gap-x-ods-4" : "min-w-0"}
          key={total}
        >
          <dt className="text-ods-label text-ods-muted-text">{copy[total]}</dt>
          <dd
            data-testid={
              values?.[total] !== undefined && (!compact || primary) ? `sales-total-${total}` : undefined
            }
            className="[font-weight:var(--ods-weight-semibold)] tabular-nums [overflow-wrap:anywhere]"
          >
            {values?.[total] !== undefined ? `${values[total]} ${values.currency}` : "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SavedSalesPositionTotals({ totals, locale }: {
  totals?: TotalValues;
  locale: Locale;
}) {
  if (!totals) return null;
  const title = locale === "de" ? "Gespeicherte Belegsummen" : "Saved document totals";
  return (
    <section aria-label={title} className="flex flex-wrap items-baseline gap-x-ods-8">
      <span className="text-ods-label text-ods-muted-text">{title}</span>
      <SalesPositionTotalsValues values={totals} locale={locale} compact primary />
    </section>
  );
}
