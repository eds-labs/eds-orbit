"use client";

import { Activity, createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/primitives";
import { PricingCurrencySelect, PricingField as Field } from "@/components/erp/sales-pricing-editors";
import type { Locale } from "@/lib/i18n";
import type { ArticleCalculationCostBasis } from "../../../../../packages/schemas/src/sales-article-calculation";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { ArticleDetail, InventoryUnit } from "./api";
import {
  ArticlePricingContext,
  defaultPricingContext,
  type PricingCapabilities,
  type PricingContext,
  type PricingLocale,
} from "./article-pricing-context";
import { ArticleCalculation } from "./article-pricing-calculation";
import { ArticlePriceQuote, ArticleRuleHistory, ArticleSalesConditionRules, ArticleSalesPrices } from "./article-pricing-sales";
import { ArticlePurchaseHistory } from "./article-purchase-history";
import { ArticleDirectSalesPrices } from "./article-pricing-direct";
import { ArticlePricingSummary, ArticlePurchaseSection } from "./article-pricing-overview";
import styles from "./article-pricing.module.css";
import { ArticleVariantPrices } from "./article-variant-prices";

export const articlePricingSections = [
  { id: "pricing-overview", label: { de: "Preisübersicht", en: "Price overview" } },
  { id: "pricing-sales", label: { de: "Verkaufspreise & Staffeln", en: "Sales prices & tiers" } },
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
  const [currencyOverride, setCurrencyOverride] = useState<PricingContext["currency"]>();
  const [revision, setRevision] = useState(0);
  const [basis, setBasis] = useState<ArticleCalculationCostBasis>("preferred");
  const [directDraft, setDirectDraft] = useState<{ reset: number | undefined; busy: boolean }>();
  const drafts = useRef(new Map<string, PriceDraftState>());
  const purchaseDrafts = useRef(new Map<string, PriceDraftState>());
  return { context, setContext, currencyOverride, setCurrencyOverride, revision, setRevision, basis, setBasis, directDraft, setDirectDraft, drafts, purchaseDrafts };
}

const PricingWorkspaceContext = createContext<ReturnType<typeof useArticlePricingState> | null>(null);

export function ArticlePricingWorkspace({ article, children }: { article: ArticleDetail; children: ReactNode }) {
  const state = useArticlePricingState(article);
  return <PricingWorkspaceContext.Provider value={state}>{children}</PricingWorkspaceContext.Provider>;
}

type PriceDraftState = { dirty: boolean; saving: boolean };

export type ArticlePriceDraftControls = {
  reset: number;
  busy?: boolean;
  onState: (state: PriceDraftState) => void;
  onPurchaseState?: (state: PriceDraftState) => void;
};

function PricingDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <details className={styles.advanced} onToggle={(event) => {
      if (event.currentTarget !== event.target) return;
      const next = event.currentTarget.open;
      setOpen(next);
      if (next) setOpened(true);
    }}>
      <summary>{label}</summary>
      {opened && (
        <Activity mode={open ? "visible" : "hidden"}>
          <div className="work-stack">{children}</div>
        </Activity>
      )}
    </details>
  );
}

export function ArticlePricing({
  article, projectId, locale, active, capabilities, purchasing, draftControls, purchaseRevision, units,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; active: PricingSection;
  capabilities: PricingCapabilities | null;
  purchasing?: (onChanged: () => void, advanced: boolean, onDraftStateChange: (state: PriceDraftState) => void) => ReactNode;
  purchaseRevision: number;
  units?: readonly InventoryUnit[];
  draftControls?: ArticlePriceDraftControls;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const workspace = useContext(PricingWorkspaceContext);
  if (!workspace) throw new Error("Article pricing requires its record workspace");
  const { context, setContext, currencyOverride, setCurrencyOverride, revision, setRevision, basis, setBasis, directDraft, setDirectDraft, drafts, purchaseDrafts } = workspace;
  const panelId = useId();
  function reportDraft(key: string, state: PriceDraftState, purchase = false) {
    const target = purchase ? purchaseDrafts.current : drafts.current;
    const prefix = `${draftControls?.reset ?? 0}:`;
    for (const id of target.keys()) if (!id.startsWith(prefix)) target.delete(id);
    const id = prefix + panelId + key;
    if (state.dirty || state.saving) target.set(id, state);
    else target.delete(id);
    const values = [...target.values()];
    const aggregate = { dirty: values.some((draft) => draft.dirty), saving: values.some((draft) => draft.saving) };
    if (purchase) draftControls?.onPurchaseState?.(aggregate);
    else {
      setDirectDraft({ reset: draftControls?.reset, busy: aggregate.dirty || aggregate.saving });
      draftControls?.onState(aggregate);
    }
  }
  const directBusy = directDraft?.reset === draftControls?.reset && directDraft?.busy === true;
  const [history, setHistory] = useState<"sales" | "conditions" | "purchase">("sales");
  const [visited, setVisited] = useState<PricingSection[]>([]);
  if (!visited.includes(active)) setVisited((current) => [...current, active]);
  const access = capabilities ?? noSales;
  const afterChange = () => setRevision((value) => value + 1);
  const historyMode = history === "conditions" && access.conditions ? "conditions"
    : history === "purchase" && purchasing ? "purchase"
    : access.sales ? "sales" : "purchase";
  const canEdit = article.master.lifecycle !== "archived";
  const salesCapabilities = canEdit ? access : { ...access, prepare: false, approve: false };
  function setCurrency(currency: PricingContext["currency"]) {
    setCurrencyOverride(currency);
    setContext((current) => ({ ...current, currency }));
    afterChange();
  }
  const shared = { projectId, locale, revision };
  return (
    <div className="work-stack" data-testid="article-pricing">
      {access.sales && (visited.includes("pricing-overview") || visited.includes("pricing-sales")) && (
        <Activity mode={active === "pricing-overview" || active === "pricing-sales" ? "visible" : "hidden"}>
          <ArticleDirectSalesPrices
            key={draftControls?.reset}
            {...shared}
            revision={revision + purchaseRevision}
            article={article}
            units={units}
            context={context}
            capabilities={salesCapabilities}
            currencyOverride={currencyOverride}
            lockContext={directBusy}
            onCurrencyChanged={setCurrency}
            showSummary={active === "pricing-overview"}
            canReadPurchase={Boolean(purchasing)}
            onChanged={afterChange}
            onPreviewTaxChange={(manualTaxBasisPoints) => setContext((current) => ({ ...current, manualTaxBasisPoints }))}
            onDraftStateChange={(state) => reportDraft("sales", state)}
          />
        </Activity>
      )}
      {!access.sales && active === "pricing-overview" && purchasing && (
        <ArticlePricingSummary {...shared} revision={revision + purchaseRevision} articleId={article.id}
          context={context} sales={false} calculation={false} canReadPurchase
          unitName={context.unit && formatPriceUnit(context.unit, locale, units?.find(({ code }) => code === context.unit))} />
      )}
      {purchasing && visited.includes("pricing-overview") && (
        <Activity mode={active === "pricing-overview" ? "visible" : "hidden"}>
          <ArticlePurchaseSection locale={locale} canReadPrices>
            {purchasing(afterChange, false, (state) => reportDraft("overview", state, true))}
          </ArticlePurchaseSection>
        </Activity>
      )}
      {access.sales && visited.includes("pricing-sales") && (
        <Activity mode={active === "pricing-sales" ? "visible" : "hidden"}>
          <PricingDisclosure label={L("Erweiterte Preisregeln und Staffeln", "Advanced price rules and tiers")}>
            <ArticleSalesPrices key={context.currency + context.on} {...shared} article={article} context={{ ...context, partnerId: undefined }} capabilities={salesCapabilities} onChanged={afterChange} />
            <ArticleVariantPrices articleId={article.id} projectId={projectId} locale={locale} write={salesCapabilities.approve} onChanged={afterChange} />
          </PricingDisclosure>
        </Activity>
      )}
      {purchasing && visited.includes("pricing-purchase") && (
        <Activity mode={active === "pricing-purchase" ? "visible" : "hidden"}>
          {purchasing(afterChange, true, (state) => reportDraft("purchase", state, true))}
        </Activity>
      )}
      {access.conditions && visited.includes("pricing-conditions") && (
        <Activity mode={active === "pricing-conditions" ? "visible" : "hidden"}>
          <ArticlePriceQuote {...shared} articleId={article.id} context={context} conditions />
          <PricingDisclosure label={L("Erweiterte Kundenkonditionen", "Advanced customer conditions")}>
            <ArticleSalesConditionRules {...shared} article={article} context={context} capabilities={salesCapabilities} onChanged={afterChange} />
          </PricingDisclosure>
        </Activity>
      )}
      {access.calculation && visited.includes("pricing-calculation") && (
        <Activity mode={active === "pricing-calculation" ? "visible" : "hidden"}>
          <ArticleCalculation {...{ projectId, locale, context, basis, setBasis }} articleId={article.id} bundle={article.master.articleType === "bundle"} canPublish={salesCapabilities.approve} onChanged={afterChange} />
        </Activity>
      )}
      {active === "pricing-history" && (
        <>
          {!access.sales && purchasing && (
            <PricingDisclosure label={L("Stichtag und Währung", "Date and currency")}>
              <div className="grid gap-3 sm:grid-cols-2">
                <DateField label={L("Stichtag", "Price date")} locale={locale} value={context.on} onChange={(event) => {
                  const on = event.target.value;
                  if (on) setContext((current) => ({ ...current, on }));
                }} />
                <Field name={L("Währung", "Currency")}><PricingCurrencySelect value={context.currency} onChange={setCurrency} /></Field>
              </div>
            </PricingDisclosure>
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
      {active !== "pricing-purchase" && access.sales && (
        <PricingDisclosure label={L("Vorschauparameter", "Preview parameters")}>
          <ArticlePricingContext {...{ article, projectId, locale, unitCatalog: units }} value={context}
            customer={active === "pricing-conditions" || active === "pricing-calculation"}
            busy={directBusy}
            onConfirm={(next) => {
              if (directBusy) return;
              setContext(next);
              afterChange();
            }} />
        </PricingDisclosure>
      )}
    </div>
  );
}
