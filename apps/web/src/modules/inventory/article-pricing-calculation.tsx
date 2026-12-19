"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading, Modal } from "@/components/ui/primitives";
import { PricingField as Field, pricingControl } from "@/components/erp/sales-pricing-editors";
import { ApiError, api, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  articleCalculationCostBasis,
  articleCalculationInput,
  type ArticleCalculationCost,
  type ArticleCalculationCostBasis,
  type ArticleCalculationInput,
  type ArticleCalculationView,
} from "../../../../../packages/schemas/src/sales-article-calculation";
import { ArticlePriceProposal } from "./article-price-proposal";
import { pricePath, type PricingContext, type PricingLocale } from "./article-pricing-context";
import { useArticlePricePost } from "./article-pricing-sales";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-pricing.module.css";

type MarginMode = "off" | "warn" | "block";
type MarginPolicy = {
  version: number; mode: MarginMode; minimumMarginBasisPoints: number;
  costBasis: ArticleCalculationCostBasis; reason: string;
};
type PolicyResult = { policy: MarginPolicy | null; canManage: boolean };
type CalculationResult = ArticleCalculationView;

export function costBasisLabel(basis: ArticleCalculationCostBasis, L: PricingLocale) {
  switch (basis) {
    case "preferred": return L("Bevorzugte gültige Bezugsquelle", "Preferred eligible source");
    case "cheapest": return L("Günstigste gültige Bezugsquelle", "Cheapest eligible source");
    case "lastActual": return L("Letzter tatsächlicher EK", "Latest accepted cost");
    case "weightedAverage": return L("Gewichteter Einkaufsdurchschnitt", "Weighted purchase average");
    case "manual": return L("Bestätigter manueller Kalkulations-EK", "Confirmed manual calculation cost");
  }
}

function BasisField({ value, onChange, L }: { value: ArticleCalculationCostBasis; onChange: (value: ArticleCalculationCostBasis) => void; L: PricingLocale }) {
  return (
    <Field name={L("Kalkulations-EK-Basis", "Calculation cost basis")}>
      <select className={pricingControl} value={value} onChange={(event) => onChange(articleCalculationCostBasis.parse(event.target.value))}>
        {articleCalculationCostBasis.options.map((basis) => <option key={basis} value={basis}>{costBasisLabel(basis, L)}</option>)}
      </select>
    </Field>
  );
}

function CostProvenance({ cost, L }: { cost: Extract<ArticleCalculationCost, { status: "available" }>; L: PricingLocale }) {
  const source = cost.provenance;
  if (!source) return null;
  if ("supplierName" in source)
    return <p>{source.supplierName} · {L("Bezugsquelle", "Supplier source")} {source.sourceId}</p>;
  if ("receiptId" in source)
    return <p>{L("Gebuchter Wareneingang", "Accepted receipt")} <time dateTime={source.occurredAt}>{source.occurredAt.slice(0, 10)}</time> · {source.receiptId}</p>;
  if ("eventCount" in source)
    return <p>{source.from} – {source.through} · {source.eventCount} {L("Kostenereignisse", "cost events")}</p>;
  return <p>{L("Manuelle Version", "Manual revision")} {source.version} · {source.effectiveOn} · {source.reason}</p>;
}

function CostReason({ reason, L }: { reason: string; L: PricingLocale }) {
  if (reason === "no_preferred_source") return L("Keine bevorzugte Bezugsquelle", "No preferred supplier source");
  if (reason === "no_comparable_source") return L("Keine vergleichbare Bezugsquelle", "No comparable supplier source");
  if (reason === "no_manual_cost") return L("Kein bestätigter manueller EK", "No confirmed manual cost");
  return `${L("Nicht verfügbar", "Unavailable")} (${reason})`;
}

function CalculationFacts({ result, L, showProfit = true }: {
  result: CalculationResult; L: PricingLocale; showProfit?: boolean;
}) {
  const { currency } = result.context;
  const unavailable = L("Nicht verfügbar", "Unavailable");
  const amount = (value: string | null) => value === null ? unavailable : `${value} ${currency}`;
  const ratio = (value: string | null) => value === null ? unavailable : `${value} %`;
  const facts = [
    [L("VK netto", "Sales net"), amount(result.sale.net)],
    [L("VK brutto", "Sales gross"), amount(result.sale.gross)],
    [L("Kalkulations-EK", "Calculation cost"), result.cost.status === "available" ? amount(result.cost.net) : <CostReason key="cost" reason={result.cost.reason} L={L} />],
    ...(showProfit ? [
      [L("Rohertrag", "Gross profit"), amount(result.metrics.grossProfitNet)],
      [L("Marge", "Margin"), ratio(result.metrics.marginPercent)],
    ] : []),
    [L("Aufschlag", "Markup"), ratio(result.metrics.markupPercent)],
    [L("Deckungsbeitrag", "Contribution"), amount(result.metrics.contributionNet)],
  ];
  return (
    <div className="work-stack" aria-live="polite">
      {result.metrics.priceSource === "proposal" && <p>{L("Ertragswerte beziehen sich auf den Preisvorschlag.", "Profit figures use the proposed price.")}</p>}
      <dl className={styles.facts}>
        {facts.map(([label, value]) => <div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>)}
        {result.sale.referenceNet && <div><dt>{L("Netto je Basiseinheit", "Net per base unit")}</dt><dd>{amount(result.sale.referenceNet.net)} / {result.sale.referenceNet.unit}</dd></div>}
      </dl>
      {result.sale.gross === null && <small>{L("Brutto erfordert eine gültige Steuerbasis.", "Gross pricing requires a valid tax basis.")}</small>}
      {result.cost.status === "available" && <CostProvenance cost={result.cost} L={L} />}
      {result.set && (
        <div className={styles.card}>
          <h3>{L("Stücklistenkalkulation", "Bill of materials calculation")} {result.set.version ? `· ${L("Version", "Revision")} ${result.set.version}` : ""}</h3>
          {result.set.version === null && <p>{L("Keine verfügbare Stücklistenversion.", "No available bill of materials revision.")}</p>}
          <ul className={styles.rows}>
            {result.set.components.map((row) => (
              <li key={row.articleId} className={styles.card}>
                <strong>{row.sku} · {row.name}</strong>
                <span>{row.quantityPerSet} {row.baseUnitCode} · {row.cost.status === "available" ? amount(row.lineCostNet) : <CostReason reason={row.cost.reason} L={L} />}</span>
                {row.cost.status === "available" && <CostProvenance cost={row.cost} L={L} />}
              </li>
            ))}
          </ul>
          <dl className={styles.facts}>
            <div><dt>{L("Set-Zusatzkosten", "Additional set costs")}</dt><dd>{amount(result.set.additionalNet)}</dd></div>
            <div><dt>{L("VK-Summe der Komponenten", "Component sales total")}</dt><dd>{amount(result.set.componentSalesNet)}</dd></div>
          </dl>
        </div>
      )}
    </div>
  );
}

export function ArticleEconomicsOverview({ projectId, articleId, locale, context, basis, setBasis, revision }: {
  projectId: string; articleId: string; locale: Locale; context: PricingContext;
  basis: ArticleCalculationCostBasis; setBasis: (basis: ArticleCalculationCostBasis) => void; revision: number;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [retry, setRetry] = useState(0);
  const preview = useArticlePricePost<CalculationResult>(`${pricePath(projectId)}/articles/${articleId}/calculation/preview`, { ...context, partnerId: undefined, channelId: undefined, costBasis: basis }, revision + retry);
  const result = preview.result;
  const unavailable = L("Nicht verfügbar", "Unavailable");
  return (
    <div className={styles.card}>
      <h3>{L("Rohertrag und Marge", "Gross profit and margin")}</h3>
      {preview.loading && <Loading label={L("Kalkulation wird geladen …", "Loading calculation…")} />}
      {preview.error && <InventoryRequestError error={preview.error} locale={locale} retry={() => setRetry((current) => current + 1)} />}
      {result && (
        <dl className={styles.profitFigures} aria-live="polite">
          <div>
            <dt>{L("Rohertrag", "Gross profit")}</dt>
            <dd>{result.metrics.grossProfitNet === null ? unavailable : `${result.metrics.grossProfitNet} ${result.context.currency}`}</dd>
          </div>
          <div>
            <dt>{L("Marge", "Margin")}</dt>
            <dd>{result.metrics.marginPercent === null ? unavailable : `${result.metrics.marginPercent} %`}</dd>
          </div>
        </dl>
      )}
      <small>{costBasisLabel(basis, L)}</small>
      <details className={styles.quoteDetails}>
        <summary>{L("Kalkulationsbasis und Details", "Calculation basis and details")}</summary>
        <div className="work-stack">
          <BasisField value={basis} onChange={setBasis} L={L} />
          {result && <CalculationFacts result={result} L={L} showProfit={false} />}
        </div>
      </details>
    </div>
  );
}

function basisPoints(raw: string) {
  const clean = raw.trim().replace(",", ".");
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(clean)) return -1;
  const [whole, fraction = ""] = clean.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function ArticleMarginPolicy({ path, currency, policy, L, onClose, onChanged }: {
  path: string; currency: PricingContext["currency"]; policy: MarginPolicy | null; L: PricingLocale;
  onClose: () => void; onChanged: () => void;
}) {
  const [mode, setMode] = useState<MarginMode>(policy?.mode ?? "off");
  const [costBasis, setCostBasis] = useState<ArticleCalculationCostBasis>(policy?.costBasis ?? "preferred");
  const [minimum, setMinimum] = useState(policy ? String(policy.minimumMarginBasisPoints / 100) : "0");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  async function save(event: FormEvent) {
    event.preventDefault();
    const points = basisPoints(minimum);
    if (points < 0 || points > 9_999 || !reason.trim()) {
      setError(L("Gib eine Mindestmarge zwischen 0 und 99,99 % und eine Begründung an.", "Enter a margin from 0 to 99.99% and a reason."));
      return;
    }
    setPending(true);
    setError("");
    try {
      await post(path, { mode, currency, costBasis, minimumMarginBasisPoints: points, reason, requestId, expectedVersion: policy?.version ?? null });
      onChanged();
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 409
        ? L("Die Regel wurde geändert. Lade die aktuelle Revision neu.", "This rule has changed. Reload its current revision.")
        : L("Die Mindestmargenregel konnte nicht gespeichert werden.", "The minimum margin rule could not be saved."));
    } finally { setPending(false); }
  }
  return (
    <Modal title={L("Mindestmarge konfigurieren", "Configure minimum margin")} onClose={() => { if (!pending) onClose(); }}>
      <form className="work-stack" onSubmit={(event) => void save(event)}>
        <p>{currency}{policy ? ` · ${L("Version", "Revision")} ${policy.version}` : ""}</p>
        <Field name={L("Regelverhalten", "Policy behavior")}>
          <select className={pricingControl} value={mode} onChange={(event) => setMode(event.target.value as MarginMode)}>
            <option value="off">{L("Aus", "Off")}</option>
            <option value="warn">{L("Warnen", "Warn")}</option>
            <option value="block">{L("Freigabe sperren", "Block publication")}</option>
          </select>
        </Field>
        <BasisField value={costBasis} onChange={setCostBasis} L={L} />
        <Field name={L("Mindestmarge (%)", "Minimum margin (%)")}><Input inputMode="decimal" value={minimum} onChange={(event) => setMinimum(event.target.value)} /></Field>
        <Field name={L("Begründung", "Reason")}><Input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>{L("Regel speichern", "Save rule")}</Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>{L("Schließen", "Close")}</Button>
        </div>
      </form>
    </Modal>
  );
}

type Strategy = "current" | "manual" | "targetMargin" | "markup" | "componentSales";

export function ArticleCalculation({
  projectId, articleId, locale, context, bundle, basis, setBasis, canPublish, onChanged,
}: {
  projectId: string; articleId: string; locale: Locale; context: PricingContext; bundle: boolean;
  basis: ArticleCalculationCostBasis; setBasis: (basis: ArticleCalculationCostBasis) => void;
  canPublish: boolean; onChanged: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const [strategy, setStrategy] = useState<Strategy>("current");
  const [target, setTarget] = useState("");
  const [rounding, setRounding] = useState<NonNullable<ArticleCalculationInput["rounding"]>>("none");
  const [variableCost, setVariableCost] = useState("");
  const [additional, setAdditional] = useState("");
  const [result, setResult] = useState<{ input: ArticleCalculationInput; value: CalculationResult }>();
  const [showPolicy, setShowPolicy] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const path = `${pricePath(projectId)}/articles/${articleId}/calculation`;
  const policy = useInventoryQuery<PolicyResult>(`${path}/policy?currency=${context.currency}`);
  const input = useMemo(() => {
    const decimal = (value: string) => value.trim().replace(",", ".");
    return articleCalculationInput.safeParse({
      ...context,
      costBasis: basis,
      ...(strategy === "manual" ? { strategy: { kind: strategy, net: decimal(target) } } :
        strategy === "targetMargin" || strategy === "markup" ? { strategy: { kind: strategy, basisPoints: basisPoints(target) } } :
          strategy === "componentSales" ? { strategy: { kind: strategy } } : {}),
      rounding,
      ...(variableCost.trim() && { variableCostNet: decimal(variableCost) }),
      ...(bundle && additional.trim() && { additionalSetCostNet: decimal(additional) }),
    });
  }, [additional, basis, bundle, context, rounding, strategy, target, variableCost]);
  const fresh = result && input.success && JSON.stringify(result.input) === JSON.stringify(input.data) ? result : undefined;
  const proposal = fresh?.value.proposal;
  const outcome = fresh?.value.marginPolicy?.outcome;
  const mode = fresh?.value.marginPolicy?.mode;
  const policyBlocked = mode === "block" && outcome !== "pass";
  async function review(event: FormEvent) {
    event.preventDefault();
    if (!input.success) {
      setError(L("Prüfe Datum, Menge und Beträge für diese Kalkulation.", "Check the date, quantity and amounts for this calculation."));
      return;
    }
    setPending(true);
    setResult(undefined);
    setError("");
    setSaved(false);
    try {
      const value = await api<CalculationResult>(`${path}/preview`, { method: "POST", body: JSON.stringify(input.data) });
      setResult({ input: input.data, value });
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403
        ? L("Die erforderliche Kalkulationsberechtigung fehlt.", "This operation requires calculation access.")
        : L("Die Kalkulation konnte nicht ermittelt werden.", "The calculation could not be evaluated."));
    } finally { setPending(false); }
  }

  return (
    <div className="work-stack">
      <form className="work-stack" onSubmit={(event) => void review(event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <BasisField value={basis} onChange={setBasis} L={L} />
          <Field name={L("Preisgrundlage", "Pricing strategy")}>
            <select className={pricingControl} value={strategy} onChange={(event) => setStrategy(event.target.value as Strategy)}>
              <option value="current">{L("Aktueller Verkaufspreis", "Current sales price")}</option>
              <option value="manual">{L("VK netto eingeben", "Enter sales net")}</option>
              <option value="targetMargin">{L("Zielmarge", "Target margin")}</option>
              <option value="markup">{L("Zielaufschlag", "Target markup")}</option>
              {bundle && <option value="componentSales">{L("VK-Summe der Komponenten", "Sum component sales prices")}</option>}
            </select>
          </Field>
          {strategy !== "current" && strategy !== "componentSales" && (
            <Field name={strategy === "manual" ? L("VK netto", "Sales net") : L("Zielwert (%)", "Target (%)")}>
              <Input inputMode="decimal" maxLength={25} value={target} onChange={(event) => setTarget(event.target.value)} />
            </Field>
          )}
          {strategy !== "current" && (
            <Field name={L("Preisrundung", "Price rounding")}>
              <select className={pricingControl} value={rounding} onChange={(event) => setRounding(event.target.value as typeof rounding)}>
                <option value="none">{L("Währungsstandard", "Currency standard")}</option>
                <option value="90">{L("Auf volle Endung ,90 aufrunden", "Round up to .90")}</option>
                <option value="99">{L("Auf volle Endung ,99 aufrunden", "Round up to .99")}</option>
              </select>
            </Field>
          )}
          <Field name={L("Variable Kosten netto (optional)", "Variable costs net (optional)")}>
            <Input inputMode="decimal" maxLength={25} value={variableCost} onChange={(event) => setVariableCost(event.target.value)} />
          </Field>
          {bundle && (
            <Field name={L("Set-Zusatzkosten netto (optional)", "Additional set costs net (optional)")}>
              <Input inputMode="decimal" maxLength={25} value={additional} onChange={(event) => setAdditional(event.target.value)} />
            </Field>
          )}
        </div>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>{pending ? L("Kalkulation läuft …", "Calculating…") : L("Kalkulation prüfen", "Review calculation")}</Button>
          {policy.fresh?.canManage && <Button type="button" size="sm" variant="outline" onClick={() => setShowPolicy(true)}>{L("Mindestmarge konfigurieren", "Configure minimum margin")}</Button>}
        </div>
      </form>
      {policy.error && <InventoryRequestError error={policy.error} locale={locale} retry={policy.refresh} />}
      {policy.fresh?.policy && (
        <p>{L("Mindestmarge", "Minimum margin")} {policy.fresh.policy.minimumMarginBasisPoints / 100} % · {costBasisLabel(policy.fresh.policy.costBasis, L)}</p>
      )}
      {result && !fresh && <Alert kind="warning">{L("Eingaben geändert. Prüfe die Kalkulation erneut.", "Inputs changed. Review the calculation again.")}</Alert>}
      {fresh && <CalculationFacts result={fresh.value} L={L} />}
      {outcome && outcome !== "pass" && outcome !== "off" && (
        <Alert kind={policyBlocked ? "error" : "warning"}>
          {outcome === "unavailable" ? L("Die Mindestmarge kann ohne verlässliche Kostenbasis nicht geprüft werden.", "The minimum margin requires a reliable cost basis.")
            : L("Der Preis unterschreitet die konfigurierte Mindestmarge.", "The price is below the configured minimum margin.")}
        </Alert>
      )}
      {proposal && (
        <div className={styles.card}>
          <h3>{L("Preisvorschlag", "Price proposal")}</h3>
          {proposal.status === "unavailable" ? <CostReason reason={proposal.reason} L={L} /> : (
            <>
              <dl className={styles.facts}>
                <div><dt>{L("Vor Rundung", "Before rounding")}</dt><dd>{proposal.unroundedNet} {context.currency}</dd></div>
                <div><dt>{L("Vorgeschlagener VK netto", "Proposed sales net")}</dt><dd>{proposal.net} {context.currency}</dd></div>
                <div><dt>{L("Rundungsdifferenz", "Rounding difference")}</dt><dd>{proposal.roundingDeltaNet} {context.currency}</dd></div>
              </dl>
              {proposal.reason && <Alert kind="warning">{proposal.reason}</Alert>}
              {canPublish && proposal.status === "ready" && !policyBlocked && (
                <Button type="button" size="sm" onClick={() => setShowPublish(true)}>{L("Preisrevision vorbereiten", "Prepare price revision")}</Button>
              )}
            </>
          )}
        </div>
      )}
      {saved && <p role="status">{L("Preisrevision freigegeben.", "Price revision published.")}</p>}
      {showPolicy && policy.fresh?.canManage && (
        <ArticleMarginPolicy path={`${path}/policy`} currency={context.currency} policy={policy.fresh.policy} L={L} onClose={() => setShowPolicy(false)}
          onChanged={() => { setShowPolicy(false); setResult(undefined); policy.refresh(); onChanged(); }} />
      )}
      {showPublish && fresh && (
        <ArticlePriceProposal {...{ projectId, articleId, locale }} input={fresh.input} result={fresh.value}
          onClose={() => setShowPublish(false)} onPublished={() => { setShowPublish(false); setResult(undefined); setSaved(true); onChanged(); }} />
      )}
    </div>
  );
}
