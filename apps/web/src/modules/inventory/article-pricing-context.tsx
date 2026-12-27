"use client";

import { useState, type FormEvent } from "react";
import { DateField } from "@/components/ui/date-field";
import { Alert, Button, Input } from "@/components/ui/primitives";
import {
  PricingCurrencySelect,
  PricingField as Field,
  PricingReferenceChooser,
  pricingControl,
} from "@/components/erp/sales-pricing-editors";
import { salesPositiveDecimal, type SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing";
import type { Locale } from "@/lib/i18n";
import { formatPrice } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleDetail, InventoryUnit } from "./api";

export type PricingLocale = (de: string, en: string) => string;

export type PricingContext = {
  on: string;
  quantity: string;
  currency: SalesPriceListRevision["currency"];
  unit?: string;
  partnerId?: string;
  channelId?: string;
  manualTaxBasisPoints?: number;
};

export type PricingCapabilities = {
  sales: boolean;
  conditions: boolean;
  prepare: boolean;
  approve: boolean;
  calculation: boolean;
  conditionPrepare?: boolean;
};

export type PricingQuote =
  | { status: "unresolved" | "conflict" | "not_available" | "approval_required"; reason: string }
  | {
      status: "resolved";
      fingerprint: string;
      unit: string;
      unitNet: string;
      unitGross: string | null;
      source: "price_book" | "manual";
      referenceNet?: { unit: string; net: string };
      validity?: { validFrom: string; validUntil: string | null };
      evidence?: {
        rule: { id: string; version: number } | null;
        list: { id: string; version: number } | null;
        discount: { id: string; version: number } | null;
        floor: { id: string; version: number } | null;
        tier: string | null;
        derivation?: { listId: string; formula: { version: number } }[];
        matrix?: { rule: { version: number } };
        quantityDiscount?: { minimum: string; basisPoints: number } | null;
      };
    };

export const pricePath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/sales/pricing`;

export function articleSaleUnits(article: Pick<ArticleDetail, "unit" | "baseUnitCode" | "units">) {
  return [...new Set([
    article.baseUnitCode ?? article.unit,
    ...article.units.filter(({ roles }) => roles.includes("sale")).map(({ unitCode }) => unitCode),
  ])];
}

export function defaultPricingContext(article: ArticleDetail): PricingContext {
  return {
    on: new Date().toISOString().slice(0, 10),
    currency: "EUR",
    quantity: "1",
    unit: articleSaleUnits(article)[0],
  };
}

export function parsePricingTax(input: string) {
  const clean = input.trim().replace(",", ".");
  if (clean === "") return undefined;
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const points = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return points <= 10_000 ? points : null;
}

function customerRef(row: { partnerId?: string; name?: string; partnerName?: string; displayName?: string; number?: string | number }) {
  const name = row.name ?? row.partnerName ?? row.displayName;
  return row.partnerId && name ? { id: row.partnerId, name, ...(row.number && { code: String(row.number) }) } : null;
}

export function ArticlePricingContext({
  article,
  projectId,
  value,
  locale,
  onConfirm,
  customer = false,
  busy = false,
  unitCatalog,
}: {
  article: ArticleDetail;
  projectId: string;
  value: PricingContext;
  locale: Locale;
  onConfirm: (value: PricingContext) => void;
  customer?: boolean;
  busy?: boolean;
  unitCatalog?: readonly InventoryUnit[];
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [draft, setDraft] = useState(value);
  const [tax, setTax] = useState(value.manualTaxBasisPoints === undefined ? "" : String(value.manualTaxBasisPoints / 100));
  const [invalid, setInvalid] = useState(false);
  const [confirmed, setConfirmed] = useState(value);
  if (confirmed !== value) {
    setConfirmed(value);
    setDraft(value);
    setTax(value.manualTaxBasisPoints === undefined ? "" : String(value.manualTaxBasisPoints / 100));
    setInvalid(false);
  }
  const units = articleSaleUnits(article);
  const changed = JSON.stringify(draft) !== JSON.stringify(value) ||
    parsePricingTax(tax) !== value.manualTaxBasisPoints;
  const update = (patch: Partial<PricingContext>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setInvalid(false);
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const quantity = salesPositiveDecimal.safeParse(draft.quantity.replace(",", "."));
    const basis = parsePricingTax(tax);
    if (!quantity.success || basis === null) {
      setInvalid(true);
      return;
    }
    const next = {
      ...draft,
      quantity: quantity.data,
      unit: units.includes(draft.unit ?? "") ? draft.unit : units[0],
      manualTaxBasisPoints: basis,
    };
    setDraft(next);
    onConfirm(next);
  }

  return (
    <form className="work-stack" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DateField label={L("Stichtag", "Price date")} locale={locale} required value={draft.on} onChange={(event) => update({ on: event.target.value })} />
        <Field name={L("Menge", "Quantity")}><Input inputMode="decimal" required maxLength={26} value={draft.quantity} onChange={(event) => update({ quantity: event.target.value })} /></Field>
        <Field name={L("Verkaufseinheit", "Sales unit")}>
          <select className={pricingControl} value={draft.unit ?? ""} onChange={(event) => update({ unit: event.target.value })}>
            {units.map((unit) => <option key={unit} value={unit}>{formatPriceUnit(unit, locale, unitCatalog?.find(({ code }) => code === unit))}</option>)}
          </select>
        </Field>
        <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={draft.currency} onChange={(currency) => update({ currency })} /></Field>
        <Field name={L("Steuersatz für Vorschau (%)", "Tax rate for preview (%)")}>
          <Input inputMode="decimal" maxLength={6} value={tax} onChange={(event) => { setTax(event.target.value); setInvalid(false); }} />
        </Field>
        {customer && (
          <Field name={L("Vertriebskanal-ID (optional)", "Commerce channel ID (optional)")}>
            <Input value={draft.channelId ?? ""} maxLength={36} onChange={(event) => update({ channelId: event.target.value.trim() || undefined })} />
          </Field>
        )}
      </div>
      {customer && (
        <PricingReferenceChooser
          L={L}
          name={L("Kunde (optional)", "Customer (optional)")}
          path={`/projects/${encodeURIComponent(projectId)}/sales/customers`}
          params={{ active: "true" }}
          toRef={customerRef}
          value={draft.partnerId ?? ""}
          onChange={(partnerId) => update({ partnerId: partnerId || undefined })}
        />
      )}
      {invalid && <Alert kind="error">{L("Menge oder Steuersatz ist ungültig.", "Enter a valid quantity and tax rate.")}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>{L("Preisvorschau aktualisieren", "Refresh price preview")}</Button>
        {changed && <small role="status">{L("Die Ergebnisse zeigen den zuletzt bestätigten Kontext.", "Results use the last confirmed context.")}</small>}
      </div>
    </form>
  );
}

export function priceUnavailableLabel(quote: Exclude<PricingQuote, { status: "resolved" }>, L: PricingLocale) {
  switch (quote.reason) {
    case "PRICE_NOT_CONFIGURED":
      return L("Für diesen Artikel ist noch kein Preis hinterlegt.", "No price has been set for this article.");
    case "SALES_VARIANT_PRICE_OVERRIDE_MISSING":
      return L("Für diese Variante fehlt ein individueller Preis.", "This variant is missing its own price.");
    case "SALES_VARIANT_PRICE_EXCLUDED":
      return L("Diese Variante ist von der Preisvererbung ausgeschlossen.", "This variant is excluded from price inheritance.");
    case "SALES_PRICE_UNIT_NOT_AVAILABLE":
    case "SALE_UNIT_UNAVAILABLE":
      return L("Für diese Einheit ist kein Preis verfügbar.", "No price is available for this unit.");
    default:
      if (quote.status === "conflict") return L("Mehrere Preisregeln treffen gleichzeitig zu.", "Multiple price rules apply at the same time.");
      if (quote.status === "approval_required") return L("Dieser Preis erfordert eine Freigabe.", "This price requires approval.");
      return L("Für diese Auswahl ist kein Preis verfügbar.", "No price is available for this selection.");
  }
}

export function QuoteAmount({ quote, currency, locale, L }: {
  quote: PricingQuote; currency: string; locale: Locale; L: PricingLocale;
}) {
  if (quote.status !== "resolved") return <span>{priceUnavailableLabel(quote, L)}</span>;
  return (
    <span>
      <strong title={formatPrice(quote.unitNet, currency, locale, true)}>{formatPrice(quote.unitNet, currency, locale)}</strong> / {formatPriceUnit(quote.unit, locale)} {L("netto", "net")}
      <br />
      {quote.unitGross === null ? L("Brutto ohne Steuerkontext nicht verfügbar", "Gross unavailable without tax context") : `${formatPrice(quote.unitGross, currency, locale)} ${L("brutto", "gross")}`}
      {quote.referenceNet && <><br />{formatPrice(quote.referenceNet.net, currency, locale)} / {formatPriceUnit(quote.referenceNet.unit, locale)} {L("netto", "net")}</>}
    </span>
  );
}
