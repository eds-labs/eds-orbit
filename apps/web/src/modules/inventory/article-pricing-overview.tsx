"use client";

import { useState, type ReactNode } from "react";
import { Alert, Loading } from "@/components/ui/primitives";
import { Panel } from "@/platform/ui/layout-patterns";
import type { Locale } from "@/lib/i18n";
import { formatPrice, formatPricePercent } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { PurchaseCostBasis } from "../../../../../packages/schemas/src/purchasing-cost-basis";
import type { ArticleCalculationView } from "../../../../../packages/schemas/src/sales-article-calculation";
import type { ArticlePriceTaxPreview } from "../../../../../packages/schemas/src/sales-article-prices";
import type { SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { pricePath, priceUnavailableLabel, type PricingContext, type PricingLocale, type PricingQuote } from "./article-pricing-context";
import { useArticlePricePost } from "./article-pricing-sales";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

export type PriceSource = "individual" | "inherited" | "calculated" | "unavailable";
type PricePage<T> = { items: T[]; page: number; pageSize: number; total: number };

export type DailyArticlePricing = {
  projectCurrency: PricingContext["currency"];
  currency: PricingContext["currency"];
  unit: string | null;
  on: string;
  taxBasisPoints: number | null;
  configuredTaxBasisPoints: number | null;
  taxPreview?: ArticlePriceTaxPreview;
  standardList: SalesPriceListRevision | null;
  standardListStatus: "active" | "missing" | "inactive" | "scheduled";
  standard: PricingQuote;
  standardSource: PriceSource;
  groups: PricePage<{ id: string; name: string; quote: PricingQuote; source: PriceSource }>;
  lists: PricePage<{ list: SalesPriceListRevision; quote: PricingQuote; source: PriceSource }>;
  discountGroups: { id: string; name: string }[];
};

export function ArticlePurchaseSection({ locale, canReadPrices, children }: {
  locale: Locale; canReadPrices: boolean; children: ReactNode;
}) {
  const title = canReadPrices ? (locale === "de" ? "Einkaufspreise" : "Purchase prices")
    : (locale === "de" ? "Bezugsquellen" : "Supplier sources");
  return (
    <Panel title={title} as="h3">
      <div className="work-stack">{children}</div>
    </Panel>
  );
}

export function ArticlePricingSummary({
  projectId, articleId, locale, context, sales, calculation, quote, canReadPurchase, revision, unitName, updatingTax,
}: {
  projectId: string; articleId: string; locale: Locale; context: PricingContext;
  sales: boolean; calculation: boolean; quote?: PricingQuote; canReadPurchase: boolean; revision: number;
  unitName?: string; updatingTax?: boolean;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [retry, setRetry] = useState(0);
  const { currency, on, unit, quantity, manualTaxBasisPoints } = context;
  const calculationPath = `${pricePath(projectId)}/articles/${articleId}/calculation/preview`;
  const totals = useArticlePricePost<ArticleCalculationView>(calculation ? calculationPath : null, {
    currency, on, unit, quantity, manualTaxBasisPoints, costBasis: "preferred",
  }, revision + retry);
  const costParams = new URLSearchParams({ currency, asOf: on, quantity, ...(unit && { unitCode: unit }) });
  const needsCostLookup = canReadPurchase && (!calculation || totals.result?.cost.status === "unavailable");
  const cost = useInventoryQuery<PurchaseCostBasis>(needsCostLookup
    ? `/projects/${encodeURIComponent(projectId)}/purchasing/articles/${encodeURIComponent(articleId)}/cost-basis?${costParams}` : null, revision);
  const costData = calculation ? totals.result?.cost : cost.fresh?.preferred;
  const preferred = costData?.status === "available" ? costData : null;
  const provenance = preferred?.provenance ?? cost.fresh?.preferred?.provenance;
  const supplierName = provenance && "supplierName" in provenance ? provenance.supplierName : null;
  const resolved = quote?.status === "resolved" ? quote : null;
  const amount = (value: string | null | undefined, suffix?: string) => {
    if (value == null) return "–";
    const text = formatPrice(value, currency, locale);
    const exact = formatPrice(value, currency, locale, true);
    return <span title={exact !== text ? exact : undefined}>{text}{suffix ? ` ${suffix}` : ""}</span>;
  };
  if (!sales && !canReadPurchase) return null;
  return (
    <Panel aria-label={L("Preiszusammenfassung", "Price summary")}>
      <div className="work-stack">
        {(totals.loading || cost.loading) && <Loading label={L("Kalkulation wird geladen …", "Loading calculation…")} />}
        {totals.error && <InventoryRequestError error={totals.error} locale={locale} retry={() => setRetry((current) => current + 1)} />}
        {cost.error && <InventoryRequestError error={cost.error} locale={locale} retry={cost.refresh} />}
        <dl className={`${styles.facts} ${styles.summaryFacts}`} aria-live="polite">
          {sales && <>
            <div><dt>{L("Standard-VK netto", "Standard sales net")}</dt><dd>{amount(resolved?.unitNet)}</dd></div>
            <div><dt>{L("Standard-VK brutto", "Standard sales gross")}</dt><dd aria-busy={updatingTax}>{amount(resolved?.unitGross, L("brutto", "gross"))}</dd></div>
          </>}
          {(canReadPurchase || calculation) && <>
            <div><dt>{L("Bevorzugter Einkaufspreis", "Preferred purchase price")}</dt><dd>{amount(preferred?.net)}</dd></div>
            <div><dt>{L("Bevorzugter Lieferant", "Preferred supplier")}</dt><dd>{supplierName ?? "–"}</dd></div>
          </>}
          {calculation && <>
            <div><dt>{L("Rohertrag", "Gross profit")}</dt><dd>{amount(totals.result?.metrics.grossProfitNet)}</dd></div>
            <div><dt>{L("Marge", "Margin")}</dt><dd>{totals.result?.metrics.marginPercent == null ? "–" : formatPricePercent(totals.result.metrics.marginPercent, locale)}</dd></div>
          </>}
        </dl>
        {quote && quote.status !== "resolved" && <p>{priceUnavailableLabel(quote, L)}</p>}
        {updatingTax
          ? <small role="status">{L("Bruttopreise werden aktualisiert …", "Updating gross prices…")}</small>
          : resolved?.unitGross === null && <small>{L("Brutto ohne Steuerkontext nicht verfügbar", "Gross unavailable without tax context")}</small>}
        {preferred && unit && <small>{currency} / {unitName || formatPriceUnit(unit, locale)}</small>}
        {calculation && totals.result?.cost.status === "unavailable" && <Alert kind="info">{L("Rohertrag und Marge benötigen einen gültigen Einkaufspreis und Verkaufspreis.", "Gross profit and margin need a valid purchase and sales price.")}</Alert>}
      </div>
    </Panel>
  );
}
