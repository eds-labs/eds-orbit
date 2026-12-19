"use client";

import { Activity, createContext, useContext, useState, type ReactNode } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { PricingCurrencySelect, PricingField as Field } from "@/components/erp/sales-pricing-editors";
import type { Locale } from "@/lib/i18n";
import type { ArticleCalculationCostBasis } from "../../../../../packages/schemas/src/sales-article-calculation";
import type { ArticleDetail } from "./api";
import {
  ArticlePricingContext,
  defaultPricingContext,
  type PricingCapabilities,
  type PricingLocale,
} from "./article-pricing-context";
import { ArticleCalculation, ArticleEconomicsOverview } from "./article-pricing-calculation";
import { ArticlePriceQuote, ArticleRuleHistory, ArticleSalesConditions, ArticleSalesPrices } from "./article-pricing-sales";
import { ArticlePurchaseHistory } from "./article-purchase-history";
import { ArticleVariantPrices } from "./article-variant-prices";

export const articlePricingSections = [
  { id: "pricing-overview", label: { de: "Preisübersicht", en: "Price overview" } },
  { id: "pricing-sales", label: { de: "Verkaufspreise", en: "Sales prices" } },
  { id: "pricing-purchase", label: { de: "Einkaufspreise", en: "Purchase prices" } },
  { id: "pricing-conditions", label: { de: "Kundenkonditionen", en: "Customer conditions" } },
  { id: "pricing-calculation", label: { de: "Kalkulation", en: "Calculation" } },
  { id: "pricing-history", label: { de: "Preishistorie", en: "Price history" } },
] as const;

export type PricingSection = (typeof articlePricingSections)[number]["id"];

export function isPricingSection(value: string | null | undefined): value is PricingSection {
  return articlePricingSections.some(({ id }) => id === value);
}

export function visibleArticlePricingSections(capabilities: PricingCapabilities | null, canReadPurchase: boolean) {
  return articlePricingSections.filter(({ id }) => {
    switch (id) {
      case "pricing-overview": return Boolean(capabilities?.sales || canReadPurchase);
      case "pricing-sales": return capabilities?.sales === true;
      case "pricing-conditions": return capabilities?.conditions === true;
      case "pricing-purchase": return canReadPurchase;
      case "pricing-calculation": return capabilities?.calculation === true;
      case "pricing-history": return Boolean(capabilities?.sales || canReadPurchase);
    }
  });
}

const noSales: PricingCapabilities = { sales: false, conditions: false, prepare: false, approve: false, calculation: false };

function useArticlePricingState(article: ArticleDetail) {
  const [context, setContext] = useState(() => defaultPricingContext(article));
  const [revision, setRevision] = useState(0);
  const [basis, setBasis] = useState<ArticleCalculationCostBasis>("preferred");
  return { context, setContext, revision, setRevision, basis, setBasis };
}

const PricingWorkspaceContext = createContext<ReturnType<typeof useArticlePricingState> | null>(null);

export function ArticlePricingWorkspace({ article, children }: { article: ArticleDetail; children: ReactNode }) {
  const state = useArticlePricingState(article);
  return <PricingWorkspaceContext.Provider value={state}>{children}</PricingWorkspaceContext.Provider>;
}

export function ArticlePricing({
  article, projectId, locale, active, capabilities, purchasing, quick = false,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; active: PricingSection;
  capabilities: PricingCapabilities | null; purchasing?: () => ReactNode; quick?: boolean;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const workspace = useContext(PricingWorkspaceContext);
  if (!workspace) throw new Error("Article pricing requires its record workspace");
  const { context, setContext, revision, setRevision, basis, setBasis } = workspace;
  const [history, setHistory] = useState<"sales" | "conditions" | "purchase">("sales");
  const [visited, setVisited] = useState<PricingSection[]>([]);
  if (!visited.includes(active)) setVisited((current) => [...current, active]);
  const access = capabilities ?? noSales;
  const afterChange = () => setRevision((value) => value + 1);
  const historyMode = history === "conditions" && access.conditions ? "conditions"
    : history === "purchase" && purchasing ? "purchase"
    : access.sales ? "sales" : "purchase";
  const canEdit = article.master.lifecycle !== "archived" && !quick;
  const salesCapabilities = canEdit ? access : { ...access, prepare: false, approve: false };
  const effectiveContext = active === "pricing-conditions" || active === "pricing-calculation"
    ? context : { ...context, partnerId: undefined, channelId: undefined };
  const shared = { projectId, locale, revision };
  return (
    <div className="work-stack" data-testid="article-pricing">
      {active !== "pricing-purchase" && access.sales && (
        <ArticlePricingContext {...{ article, projectId, locale }} value={context}
          customer={active === "pricing-conditions" || active === "pricing-calculation"}
          onConfirm={(next) => { setContext(next); afterChange(); }} />
      )}
      {active === "pricing-overview" && (
        <>
          {access.sales && <ArticlePriceQuote {...shared} articleId={article.id} context={effectiveContext} />}
          {access.calculation && <ArticleEconomicsOverview {...shared} articleId={article.id} context={effectiveContext} basis={basis} setBasis={setBasis} />}
          {!access.calculation && purchasing?.()}
        </>
      )}
      {access.sales && !quick && visited.includes("pricing-sales") && (
        <Activity mode={active === "pricing-sales" ? "visible" : "hidden"}>
          <ArticleSalesPrices key={context.currency + context.on} {...shared} article={article} context={{ ...context, partnerId: undefined }} capabilities={salesCapabilities} onChanged={afterChange} />
          <ArticleVariantPrices articleId={article.id} projectId={projectId} locale={locale} write={salesCapabilities.approve} onChanged={afterChange} />
        </Activity>
      )}
      {active === "pricing-purchase" && purchasing?.()}
      {access.sales && !quick && visited.includes("pricing-conditions") && (
        <Activity mode={active === "pricing-conditions" ? "visible" : "hidden"}>
          <ArticleSalesConditions {...shared} article={article} context={context} capabilities={salesCapabilities} onChanged={afterChange} />
        </Activity>
      )}
      {access.calculation && !quick && visited.includes("pricing-calculation") && (
        <Activity mode={active === "pricing-calculation" ? "visible" : "hidden"}>
          <ArticleCalculation {...{ projectId, locale, context, basis, setBasis }} articleId={article.id} bundle={article.master.articleType === "bundle"} canPublish={salesCapabilities.approve} onChanged={afterChange} />
        </Activity>
      )}
      {active === "pricing-history" && (
        <>
          {!access.sales && purchasing && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name={L("Stichtag", "Price date")}><Input type="date" value={context.on} onChange={(event) => {
                const on = event.target.value;
                if (on) setContext((current) => ({ ...current, on }));
              }} /></Field>
              <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={context.currency} onChange={(currency) => setContext((current) => ({ ...current, currency }))} /></Field>
            </div>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label={L("Preishistorie wählen", "Choose price history")}>
            {access.sales && <Button variant="outline" type="button" aria-pressed={historyMode === "sales"} onClick={() => setHistory("sales")}>{L("Verkaufspreise", "Sales prices")}</Button>}
            {access.conditions && <Button variant="outline" type="button" aria-pressed={historyMode === "conditions"} onClick={() => setHistory("conditions")}>{L("Konditionen", "Conditions")}</Button>}
            {purchasing && <Button variant="outline" type="button" aria-pressed={historyMode === "purchase"} onClick={() => setHistory("purchase")}>{L("Einkaufspreise", "Purchase prices")}</Button>}
          </div>
          {historyMode === "purchase" && purchasing ? (
            <ArticlePurchaseHistory key={context.currency + context.on} {...{ projectId, locale, context }} articleId={article.id} />
          ) : access.sales && (
            <ArticleRuleHistory {...shared} articleId={article.id} currency={context.currency} on={context.on} scope={historyMode === "conditions" ? "conditions" : "rules"} />
          )}
        </>
      )}
      {quick && <Alert kind="info">{L("Für Preisrevisionen und Freigaben öffne die Artikelvollansicht.", "Open full article details to edit or publish price revisions.")}</Alert>}
    </div>
  );
}
