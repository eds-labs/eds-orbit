"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleDetail, InventoryUnit } from "./api";
import { articleHref } from "./article-navigation";
import { ArticleDirectSalesPrices } from "./article-pricing-direct";
import { ArticlePricingSummary, ArticlePurchaseSection } from "./article-pricing-overview";
import { ArticleSources } from "./article-sources";
import { defaultPricingContext, type PricingCapabilities, type PricingContext } from "./article-pricing-context";
import type { ArticlePriceDraftControls } from "./article-pricing";

export function ArticlePriceQuick({
  projectId, article, locale, capabilities, purchaseUnavailable, canReadPurchase, draftControls, units,
  revision, onChanged, onNavigateToDetails,
}: {
  projectId: string; article: ArticleDetail; locale: Locale; units?: readonly InventoryUnit[]; capabilities: PricingCapabilities;
  purchaseUnavailable: boolean; canReadPurchase: boolean;
  draftControls?: ArticlePriceDraftControls;
  revision: number; onChanged: () => void;
  onNavigateToDetails: () => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [context, setContext] = useState(() => defaultPricingContext(article));
  const [currency, setCurrency] = useState<PricingContext["currency"]>();

  return (
    <div className="work-stack">
      <ArticleDirectSalesPrices {...{ article, projectId, locale, context, capabilities, revision, onChanged, canReadPurchase, units }}
        showSummary currencyOverride={currency} onCurrencyChanged={setCurrency}
        onPreviewTaxChange={(manualTaxBasisPoints) => setContext((current) => ({ ...current, manualTaxBasisPoints }))}
        onDraftStateChange={draftControls?.onState} />
      <Link href={`${articleHref(projectId, article.id)}?articleSection=pricing-sales`} onNavigate={onNavigateToDetails}>
        {L("Preislisten und Staffeln öffnen", "Open price lists and tiers")}
      </Link>
      {purchaseUnavailable && <Alert kind="info">{L("Einkaufspreise sind in diesem Projekt nicht verfügbar.", "Purchase prices are unavailable in this project.")}</Alert>}
    </div>
  );
}

export function ArticlePurchaseQuick({
  projectId, article, locale, canReadPrices, canWrite, showSummary, revision, onChanged, onDraftStateChange, onNavigateToDetails, units,
}: {
  projectId: string; article: ArticleDetail; locale: Locale;
  units?: readonly InventoryUnit[]; canReadPrices: boolean; canWrite: boolean; showSummary: boolean; revision: number; onChanged: () => void;
  onDraftStateChange?: ArticlePriceDraftControls["onPurchaseState"];
  onNavigateToDetails: () => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [context] = useState(() => defaultPricingContext(article));
  return (
    <div className="work-stack">
      {showSummary && <ArticlePricingSummary {...{ projectId, locale, context, revision }}
        articleId={article.id} sales={false} calculation={false} canReadPurchase={canReadPrices}
        unitName={context.unit && formatPriceUnit(context.unit, locale, units?.find(({ code }) => code === context.unit))} />}
      <ArticlePurchaseSection locale={locale} canReadPrices={canReadPrices}>
        <ArticleSources articleId={article.id} projectId={projectId} locale={locale}
          baseUnitCode={article.baseUnitCode} articleUnits={article.units}
          compact quick canReadPrices={canReadPrices} canWrite={canWrite} allowManualEdit={false}
          onDraftStateChange={onDraftStateChange} onPricingChanged={onChanged} />
      </ArticlePurchaseSection>
      {canReadPrices && (
        <Link href={`${articleHref(projectId, article.id)}?articleSection=pricing-purchase`} onNavigate={onNavigateToDetails}>
          {L("Bezugsquellen und Preisvergleich öffnen", "Open supplier sources and price comparison")}
        </Link>
      )}
    </div>
  );
}
