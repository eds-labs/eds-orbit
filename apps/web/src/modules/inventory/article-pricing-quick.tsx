"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Loading } from "@/components/ui/primitives";
import { PricingCurrencySelect, PricingField as Field } from "@/components/erp/sales-pricing-editors";
import type { Locale } from "@/lib/i18n";
import type { PurchaseCostBasis } from "../../../../../packages/schemas/src/purchasing-cost-basis";
import type { SalesPriceRuleRevision } from "../../../../../packages/schemas/src/sales-pricing";
import type { ArticleDetail } from "./api";
import { articleHref } from "./article-navigation";
import { ArticleDirectSalesPrices } from "./article-pricing-direct";
import { ArticleSources } from "./article-sources";
import {
  defaultPricingContext, QuoteAmount, pricePath, type PricingCapabilities, type PricingContext, type PricingQuote,
} from "./article-pricing-context";
import type { ArticlePriceDraftControls } from "./article-pricing";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

type QuickPrice = {
  quote: PricingQuote;
  version: number | null;
  rule: SalesPriceRuleRevision | null;
};

export function ArticlePriceQuick({
  projectId, article, locale, capabilities, purchaseUnavailable, draftControls, onChanged, onNavigateToDetails,
}: {
  projectId: string; article: ArticleDetail; locale: Locale; capabilities: PricingCapabilities;
  purchaseUnavailable: boolean;
  draftControls?: ArticlePriceDraftControls;
  onChanged: () => void;
  onNavigateToDetails: () => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [currency, setCurrency] = useState<PricingContext["currency"]>("EUR");
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState({ dirty: false, saving: false });
  const path = `${pricePath(projectId)}/articles/${encodeURIComponent(article.id)}/quick?${new URLSearchParams({ currency })}`;
  const result = useInventoryQuery<QuickPrice>(path);
  const current = result.data;
  const editableRevisionId = current?.rule?.id ??
    (current?.quote.status === "unresolved" && current.quote.reason === "PRICE_NOT_CONFIGURED" ? null : undefined);
  const canEdit = article.master.lifecycle !== "archived" && capabilities.prepare;

  return (
    <div className="work-stack">
      <div className={styles.card}>
        <h3>{L("Aktueller Verkaufspreis", "Current sales price")}</h3>
        <fieldset className={styles.priceCurrency} disabled={draft.dirty || draft.saving}>
          <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={currency} onChange={setCurrency} /></Field>
        </fieldset>
        {result.loading && <Loading label={L("Preis wird ermittelt …", "Resolving price…")} />}
        {result.error && <InventoryRequestError error={result.error} locale={locale} retry={result.refresh} />}
        {current && (
          <>
            <p aria-live="polite"><QuoteAmount quote={current.quote} currency={currency} L={L} /></p>
            {current.version !== null && <small>{L("Preisrevision", "Price revision")} {current.version}</small>}
          </>
        )}
      </div>
      {(canEdit && current || draft.dirty || draft.saving) && (
        <ArticleDirectSalesPrices
          article={article} projectId={projectId} locale={locale}
          context={{ ...defaultPricingContext(article), currency }} capabilities={capabilities}
          revision={revision}
          quick={{ editableRevisionId, loading: !result.fresh, refreshQuote: result.refresh }}
          onChanged={() => {
            result.refresh();
            setRevision((value) => value + 1);
            onChanged();
          }}
          onDraftStateChange={(state) => {
            setDraft(state);
            draftControls?.onState(state);
          }}
        />
      )}
      <Link href={`${articleHref(projectId, article.id)}?articleSection=pricing-sales`} onNavigate={onNavigateToDetails}>
        {L("Preislisten und Staffeln öffnen", "Open price lists and tiers")}
      </Link>
      {purchaseUnavailable && <Alert kind="info">{L("Einkaufspreise sind in diesem Projekt nicht verfügbar.", "Purchase prices are unavailable in this project.")}</Alert>}
    </div>
  );
}

export function ArticlePurchaseQuick({
  projectId, article, locale, canReadPrices, canWrite, onChanged, onDraftStateChange, onNavigateToDetails,
}: {
  projectId: string; article: ArticleDetail; locale: Locale;
  canReadPrices: boolean; canWrite: boolean; onChanged: () => void;
  onDraftStateChange?: ArticlePriceDraftControls["onPurchaseState"];
  onNavigateToDetails: () => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [currency, setCurrency] = useState<PricingContext["currency"]>("EUR");
  const [asOf] = useState(() => new Date().toISOString().slice(0, 10));
  const search = new URLSearchParams({ currency, asOf, quantity: "1" });
  const result = useInventoryQuery<PurchaseCostBasis>(
    canReadPrices ? `/projects/${encodeURIComponent(projectId)}/purchasing/articles/${encodeURIComponent(article.id)}/cost-basis?${search}` : null,
  );
  const data = result.fresh;
  const preferred = data?.preferred?.status === "available" ? data.preferred : null;
  const quote = preferred?.provenance.quote;
  return (
    <div className="work-stack">
      {canReadPrices && (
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
        </div>
      )}
      <div className={styles.card}>
        <h3>{canReadPrices ? L("Lieferantenpreise", "Supplier purchase prices") : L("Bezugsquellen", "Supplier sources")}</h3>
        <ArticleSources articleId={article.id} projectId={projectId} locale={locale}
          baseUnitCode={article.baseUnitCode} articleUnits={article.units}
          compact quick canReadPrices={canReadPrices} canWrite={canWrite} allowManualEdit={false}
          onDraftStateChange={onDraftStateChange} onPricingChanged={() => {
            if (canReadPrices) result.refresh();
            onChanged();
          }} />
      </div>
      {canReadPrices && (
        <Link href={`${articleHref(projectId, article.id)}?articleSection=pricing-purchase`} onNavigate={onNavigateToDetails}>
          {L("Bezugsquellen und Preisvergleich öffnen", "Open supplier sources and price comparison")}
        </Link>
      )}
    </div>
  );
}
