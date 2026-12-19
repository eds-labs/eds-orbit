"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { PricingCurrencySelect, PricingField as Field } from "@/components/erp/sales-pricing-editors";
import type { Locale } from "@/lib/i18n";
import type { PurchaseCostBasis } from "../../../../../packages/schemas/src/purchasing-cost-basis";
import type { SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { articleHref } from "./article-navigation";
import { QuoteAmount, pricePath, type PricingContext, type PricingQuote } from "./article-pricing-context";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

type QuickPrice = {
  quote: PricingQuote;
  version: number | null;
  rule: SalesPriceRuleRevision | null;
};

export function ArticlePriceQuick({
  projectId, articleId, locale, canPrepare, purchaseUnavailable, onEdit,
}: {
  projectId: string; articleId: string; locale: Locale; canPrepare: boolean; purchaseUnavailable: boolean;
  onEdit: (rule: SalesPriceRuleRevision, refresh: () => void) => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [currency, setCurrency] = useState<PricingContext["currency"]>("EUR");
  const path = `${pricePath(projectId)}/articles/${encodeURIComponent(articleId)}/quick?${new URLSearchParams({ currency })}`;
  const result = useInventoryQuery<QuickPrice>(path);
  const current = result.fresh;

  return (
    <div className={styles.card}>
      <h3>{L("Aktueller Verkaufspreis", "Current sales price")}</h3>
      <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={currency} onChange={setCurrency} /></Field>
      {result.loading && <Loading label={L("Preis wird ermittelt …", "Resolving price…")} />}
      {result.error && <InventoryRequestError error={result.error} locale={locale} retry={result.refresh} />}
      {current && (
        <>
          <p aria-live="polite"><QuoteAmount quote={current.quote} currency={currency} L={L} /></p>
          {current.version !== null && <p>{L("Preisrevision", "Price revision")} {current.version}</p>}
          {current.rule && canPrepare && (
            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(current.rule!, result.refresh)}>
              {L("Festpreis bearbeiten", "Edit fixed price")}
            </Button>
          )}
        </>
      )}
      <Link href={`${articleHref(projectId, articleId)}?articleSection=pricing-sales`}>
        {L("Preislisten und Staffeln öffnen", "Open price lists and tiers")}
      </Link>
      {purchaseUnavailable && <Alert kind="info">{L("Einkaufspreise sind in diesem Projekt nicht verfügbar.", "Purchase prices are unavailable in this project.")}</Alert>}
    </div>
  );
}

export function ArticlePurchaseQuick({
  projectId, articleId, locale,
}: {
  projectId: string; articleId: string; locale: Locale;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [currency, setCurrency] = useState<PricingContext["currency"]>("EUR");
  const [asOf] = useState(() => new Date().toISOString().slice(0, 10));
  const search = new URLSearchParams({ currency, asOf, quantity: "1" });
  const result = useInventoryQuery<PurchaseCostBasis>(
    `/projects/${encodeURIComponent(projectId)}/purchasing/articles/${encodeURIComponent(articleId)}/cost-basis?${search}`,
  );
  const data = result.fresh;
  const preferred = data?.preferred?.status === "available" ? data.preferred : null;
  const quote = preferred?.provenance.quote;
  return (
    <div className={styles.card}>
      <h3>{L("Bevorzugter Einkaufspreis", "Preferred purchase price")}</h3>
      <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={currency} onChange={setCurrency} /></Field>
      {result.loading && <Loading label={L("Einkaufspreis wird ermittelt …", "Resolving purchase price…")} />}
      {result.error && <InventoryRequestError error={result.error} locale={locale} retry={result.refresh} />}
      {data && (
        preferred && quote ? <p>{preferred.net} {data.currency} / {data.unitCode} · {preferred.provenance.supplierName}
          {quote.sourceVersion && ` · ${L("Revision", "Revision")} ${quote.sourceVersion}`}</p>
          : <p>{L("Kein gültiger bevorzugter Preis in diesem Kontext.", "No current preferred price for this context.")}</p>
      )}
      {data?.lastActual.status === "available" && <p>{L("Letzter akzeptierter EK", "Last accepted cost")} · {data.lastActual.net} {data.currency} / {data.unitCode}</p>}
      <Link href={`${articleHref(projectId, articleId)}?articleSection=pricing-purchase`}>
        {L("Bezugsquellen und Preisvergleich öffnen", "Open supplier sources and price comparison")}
      </Link>
    </div>
  );
}
