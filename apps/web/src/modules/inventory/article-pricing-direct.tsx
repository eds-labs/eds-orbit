"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GovernedPriceActions } from "@/components/erp/sales-price-review";
import { PricingCurrencySelect, PricingField as Field } from "@/components/erp/sales-pricing-editors";
import { Alert, Badge, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { formatPrice, formatPriceQuantity, priceInputText } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import { decimalToMicros } from "../../../../../packages/money/src/index";
import {
  salesPositiveDecimal,
  salesPriceRuleInput,
  type SalesPriceListRevision,
  type SalesPriceRuleInput,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import type { ArticlePriceTaxPreview } from "../../../../../packages/schemas/src/sales-article-prices";
import { ArticlePriceTaxControls } from "./article-price-tax-preview";
import type { ArticleDetail, InventoryUnit } from "./api";
import {
  articleSaleUnits,
  priceUnavailableLabel,
  parsePricingTax,
  pricePath,
  type PricingCapabilities,
  type PricingContext,
  type PricingLocale,
  type PricingQuote,
} from "./article-pricing-context";
import { ArticlePricingSummary, type DailyArticlePricing, type PriceSource } from "./article-pricing-overview";
import { InventoryRequestError } from "./inventory-request-error";
import styles from "./article-pricing.module.css";

type DirectKind = "price" | "retail" | "floor";
type PricePage<T> = { items: T[]; total: number; pageSize: number };
type DirectPriceData = {
  overview: DailyArticlePricing;
  heads: SalesPriceRuleRevision[];
  effective: SalesPriceRuleRevision[];
};
type DraftState = { dirty: boolean; saving: boolean };
type FixedSlot = {
  current?: SalesPriceRuleRevision;
  unavailable?: "scheduled" | "ambiguous" | "listChanged" | "campaign";
  previousIds?: string[];
};
type PriceTarget = { kind: DirectKind; listId?: string; groupId?: string };
type AmountPreview = { net: string; gross: string | null; taxBasisPoints: number | null };
type TaxInput = {
  taxMode: ArticlePriceTaxPreview["mode"];
  taxCountryCode?: string;
  taxOn?: string;
  manualTaxBasisPoints?: number;
};
type SalesPriceDraft = { basis: "net" | "gross"; text: string; versionKey: string; requestId: string; tax: number | null };

const today = () => new Date().toISOString().slice(0, 10);

async function pricePages<T>(path: string, signal: AbortSignal) {
  const pageSize = 50;
  const read = (page: number) => api<PricePage<T>>(
    path + "&pageSize=" + pageSize + "&page=" + page,
    { signal },
  );
  const first = await read(1);
  const items = [...first.items];
  const pages = Math.ceil(first.total / first.pageSize);
  for (let page = 2; page <= pages; page++) items.push(...(await read(page)).items);
  return items;
}

function ruleQuery(articleId: string, currency: string, unit: string) {
  return new URLSearchParams({ articleId, currency, unitCode: unit });
}

async function loadDirectPrices(path: string, base: string, articleId: string, conditions: boolean, signal: AbortSignal): Promise<DirectPriceData> {
  const overview = await api<DailyArticlePricing>(path, { signal });
  const { currency, unit, on } = overview;
  if (!unit) return { overview, heads: [], effective: [] };
  const query = ruleQuery(articleId, currency, unit);
  const scopes = [base + "/rules?" + query, ...(conditions ? [base + "/conditions?" + query] : [])];
  const heads = (await Promise.all(scopes.map((resource) => pricePages<SalesPriceRuleRevision>(resource, signal)))).flat();
  const effective = heads.some((row) => row.validFrom > on)
    ? (await Promise.all(scopes.map((resource) => pricePages<SalesPriceRuleRevision>(resource + "&on=" + on + "&archived=false", signal)))).flat()
    : heads.filter((row) => !row.archived && (!row.validUntil || row.validUntil >= on));
  return { overview, heads, effective };
}

function fixedSlot(data: Pick<DirectPriceData, "heads" | "effective">, { kind, listId, groupId }: PriceTarget, on: string): FixedSlot {
  const isMatch = (row: SalesPriceRuleRevision) => (
    row.scope === (groupId ? "group" : listId ? "list" : "standard") &&
    row.listId === (listId ?? null) &&
    row.groupId === (groupId ?? null) &&
    row.value.kind === kind &&
    (row.value.kind !== "price" || (!row.value.campaign && !row.value.channelId))
  );
  const effective = data.effective.filter(isMatch);
  if (effective.length > 1) return { unavailable: "ambiguous" };
  const [current] = effective;
  const matchingHeads = data.heads.filter(isMatch);
  if (matchingHeads.some((row) => row.validFrom > on)) {
    return { current, unavailable: "scheduled" };
  }
  return { current, previousIds: matchingHeads.map((row) => row.ruleId).sort() };
}

const inputAmount = (text: string) => text.trim().replace(",", ".");

function newValue(kind: DirectKind, net: string): SalesPriceRuleInput["value"] {
  if (kind === "price") return { kind, net, campaign: false, combinable: true, convert: false };
  return { kind, net, convert: false };
}

function changedValue(current: SalesPriceRuleRevision | undefined, kind: DirectKind, net: string) {
  if (current && "net" in current.value) return { ...current.value, net };
  return newValue(kind, net);
}

// Two first-time direct edits of the same slot must contend on expectedVersion.
// Closed rule IDs allow a later price to start independently of archived history.
async function newRuleId(identity: readonly unknown[]) {
  const input = new TextEncoder().encode(JSON.stringify(identity));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input), 0, 16);
  digest[6] = (digest[6]! & 15) | 128;
  digest[8] = (digest[8]! & 63) | 128;
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function SourceLabel({ source, L }: { source: PriceSource; L: PricingLocale }) {
  if (source === "unavailable") return null;
  return <Badge tone="neutral">{source === "individual" ? L("Individuell", "Individual")
    : source === "inherited" ? L("Geerbt", "Inherited") : L("Berechnet", "Calculated")}</Badge>;
}

function ResolvedPriceDetails({ quote, source, currency, locale, L }: {
  quote: PricingQuote; source: PriceSource; currency: string; locale: Locale; L: PricingLocale;
}) {
  if (quote.status !== "resolved") return <small>{priceUnavailableLabel(quote, L)}</small>;
  const e = quote.evidence;
  return (
    <details className={styles.quoteDetails}>
      <summary>{L("Wirksamer Preis", "Effective price")} · {formatPrice(quote.unitNet, currency, locale)} {L("netto", "net")}{quote.unitGross === null ? "" : ` · ${formatPrice(quote.unitGross, currency, locale)} ${L("brutto", "gross")}`}</summary>
      <dl className={styles.facts}>
        {formatPrice(quote.unitNet, currency, locale) !== formatPrice(quote.unitNet, currency, locale, true) && (
          <div><dt>{L("Netto mit voller Genauigkeit", "Net at full precision")}</dt><dd>{formatPrice(quote.unitNet, currency, locale, true)}</dd></div>
        )}
        {quote.unitGross !== null && formatPrice(quote.unitGross, currency, locale) !== formatPrice(quote.unitGross, currency, locale, true) && (
          <div><dt>{L("Brutto mit voller Genauigkeit", "Gross at full precision")}</dt><dd>{formatPrice(quote.unitGross, currency, locale, true)}</dd></div>
        )}
        <div><dt>{L("Preisquelle", "Price source")}</dt><dd><SourceLabel source={source} L={L} /></dd></div>
        {e?.rule && <div><dt>{L("Festpreisrevision", "Fixed price revision")}</dt><dd>{e.rule.version}</dd></div>}
        {e?.list && <div><dt>{L("Preislistenrevision", "Price list revision")}</dt><dd>{e.list.version}</dd></div>}
        {e?.discount && <div><dt>{L("Rabattrevision", "Discount revision")}</dt><dd>{e.discount.version}</dd></div>}
        {e?.matrix && <div><dt>{L("Rabattmatrixrevision", "Discount matrix revision")}</dt><dd>{e.matrix.rule.version}</dd></div>}
        {e?.derivation?.length ? <div><dt>{L("Listenformel", "List formula")}</dt><dd>{e.derivation.map(({ formula }) => formula.version).join(" → ")}</dd></div> : null}
        {e?.tier && <div><dt>{L("Staffel ab", "Tier from")}</dt><dd>{formatPriceQuantity(e.tier, locale)}</dd></div>}
        {e?.quantityDiscount && <div><dt>{L("Mengenrabatt ab", "Quantity discount from")}</dt><dd>{formatPriceQuantity(e.quantityDiscount.minimum, locale)}</dd></div>}
        {e?.floor && <div><dt>{L("Mindestpreisrevision", "Minimum price revision")}</dt><dd>{e.floor.version}</dd></div>}
      </dl>
    </details>
  );
}

function DirectPriceForm({
  articleId, projectId, locale, unit, unitName, currency, on, target, slot, title,
  netLabel, grossLabel, quote, source, effectiveTax, taxInput, setup, precise, previewFixedGross = false,
  refreshPending, capabilities, onDraftChange, onPublished, onConflict,
}: {
  articleId: string; projectId: string; locale: Locale; unit: string; unitName: string;
  currency: PricingContext["currency"]; on: string; target: PriceTarget; slot: FixedSlot;
  title: string; netLabel: string; grossLabel?: string; quote?: PricingQuote; source?: PriceSource;
  effectiveTax: number | null; taxInput: TaxInput; setup?: "missing" | "inactive";
  precise: boolean; refreshPending: boolean; capabilities: PricingCapabilities; previewFixedGross?: boolean;
  onDraftChange: (draft: DraftState) => void; onPublished: () => void; onConflict: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const base = pricePath(projectId);
  const endpoint = base + (target.groupId ? "/conditions" : "/rules");
  const articleEndpoint = base + "/articles/" + articleId;
  const { current, unavailable } = slot;
  const versionKey = current ? current.ruleId + ":" + current.version : "new";
  const currentNet = current && "net" in current.value ? current.value.net : "";
  const [input, setInput] = useState<SalesPriceDraft>();
  const [amount, setAmount] = useState<{ key: string; value: AmountPreview }>();
  const [grossFocused, setGrossFocused] = useState(false);
  const [listConfirmation, setListConfirmation] = useState(false);
  const [setupListId, setSetupListId] = useState<string>();
  const [reviewed, setReviewed] = useState<{ rule: SalesPriceRuleInput; amountKey: string }>();
  const [governed, setGoverned] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const dirtyRef = useRef(false);
  const [error, setError] = useState("");
  const hasTax = effectiveTax !== null;
  const setupRequired = setup && !setupListId && !target.listId;
  const reactivating = setup === "inactive";
  const needsSetupPermission = setupRequired && !capabilities.approve;
  const disabled = !capabilities.prepare || needsSetupPermission || Boolean(unavailable) || busy || refreshPending;
  const stale = Boolean(input && input.versionKey !== versionKey);
  const dirty = Boolean(input);
  const entered = input?.text ?? currentNet;
  const parsed = salesPositiveDecimal.safeParse(inputAmount(entered));
  const normalized = parsed.success ? parsed.data : null;
  const amountBasis = input?.basis ?? "net";
  const amountKey = JSON.stringify([currency, amountBasis, normalized, effectiveTax, taxInput]);
  const converted = amount?.key === amountKey ? amount.value : undefined;
  const net = amountBasis === "gross" ? converted?.net ?? "" : entered;
  const ruleGross = current && source === "individual" && quote?.status === "resolved" &&
    quote.evidence?.rule?.id === current.id && !quote.evidence.floor ? quote.unitGross : null;
  const calculatedGross = converted?.gross ?? (!dirty && hasTax ? ruleGross : null);
  const validReview = reviewed?.rule.validFrom === on && reviewed.amountKey === amountKey;
  const awaitingPublication = capabilities.approve && capabilities.prepare && !unavailable && !stale && validReview;
  const canPublish = awaitingPublication && !busy && !refreshPending;

  useEffect(() => {
    if (refreshPending || !grossLabel || !hasTax || !normalized || (!input && !grossFocused && !previewFixedGross)) return;
    if (!input && ruleGross !== null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<AmountPreview>(articleEndpoint + "/amount-preview", {
        method: "POST",
        body: JSON.stringify({ currency, basis: amountBasis, amount: normalized, ...taxInput }),
        signal: controller.signal,
      }).then(
        (value) => { if (!controller.signal.aborted && value.taxBasisPoints === effectiveTax) setAmount({ key: amountKey, value }); },
        () => { /* An explicit review retries or reports the error. */ },
      );
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [amountBasis, amountKey, articleEndpoint, currency, grossFocused, grossLabel, hasTax, input, normalized, previewFixedGross, effectiveTax, refreshPending, ruleGross, taxInput]);

  function reportPending(pending: boolean) {
    inFlight.current = pending;
    setBusy(pending);
    onDraftChange({ dirty: dirtyRef.current, saving: pending });
  }

  function edit(basis: SalesPriceDraft["basis"], text: string) {
    dirtyRef.current = true;
    setInput({ basis, text, versionKey: input?.versionKey ?? versionKey, requestId: crypto.randomUUID(), tax: effectiveTax });
    setReviewed(undefined);
    setListConfirmation(false);
    setGoverned(false);
    setError("");
    onDraftChange({ dirty: true, saving: false });
  }

  function reset() {
    dirtyRef.current = false;
    setInput(undefined);
    setReviewed(undefined);
    setListConfirmation(false);
    setGoverned(false);
    setError("");
    onDraftChange({ dirty: false, saving: inFlight.current });
    if (setupListId) {
      setSetupListId(undefined);
      onConflict();
    }
  }

  function published() {
    reset();
    onPublished();
  }

  function showError(reason: unknown) {
    if (reason instanceof ApiError && reason.code === "VERSION_CONFLICT") {
      setReviewed(undefined);
      setError(L("Der Preis wurde zwischenzeitlich geändert.", "The price changed while you were editing."));
      onConflict();
    } else if (reason instanceof ApiError && reason.code === "SALES_PRICE_TAX_RATE_REQUIRED") {
      setError(L("Für diesen Bruttopreis fehlt ein gültiger Steuersatz. Prüfe Steuerland und Stichtag.", "This gross price needs a valid VAT rate. Review the tax country and date."));
      onConflict();
    } else if (reason instanceof ApiError && reason.code === "SALES_STANDARD_PRICE_LIST_INACTIVE") {
      setListConfirmation(false);
      setError(L("Der Status der Standardpreisliste hat sich geändert. Prüfe die aktualisierte Einrichtung.", "The default price list status changed. Review the updated setup."));
      onConflict();
    } else {
      setError(reason instanceof ApiError && reason.status === 403
        ? L("Deine Berechtigung reicht für diese Aktion nicht aus.", "Your role does not allow this action.")
        : L("Der Preis konnte nicht gespeichert werden. Prüfe Betrag und Preisregeln und versuche es erneut.", "The price could not be saved. Check the amount and price rules and try again."));
    }
  }

  async function review(event?: FormEvent, confirmSetup = false) {
    event?.preventDefault();
    if (disabled || inFlight.current || stale || !input) return;
    if (on !== today()) {
      onConflict();
      return;
    }
    if (!normalized || (input.basis === "gross" && !hasTax)) {
      setError(L("Gib einen gültigen positiven Preis ein.", "Enter a valid positive price."));
      return;
    }
    if (setupRequired && !confirmSetup) {
      setListConfirmation(true);
      return;
    }
    reportPending(true);
    setError("");
    setReviewed(undefined);
    setGoverned(false);
    try {
      const checked = await post<AmountPreview>(articleEndpoint + "/amount-preview", {
        currency, basis: input.basis, amount: normalized, ...taxInput,
      });
      if (input.basis === "gross" && checked.taxBasisPoints !== effectiveTax) {
        setError(L("Der Steuersatz wurde geändert. Prüfe den Preis erneut.", "The VAT rate changed. Review the price again."));
        onConflict();
        return;
      }
      const resolvedNet = input.basis === "gross" ? checked.net : normalized;
      const requestId = input.tax === effectiveTax ? input.requestId : crypto.randomUUID();
      if (requestId !== input.requestId) setInput({ ...input, requestId, tax: effectiveTax });
      let listId = setupListId ?? target.listId ?? null;
      let currentSlot = slot;
      if (setupRequired) {
        const { list, created } = await post<{ list: SalesPriceListRevision; created: boolean }>(
          articleEndpoint + "/standard-list", { currency, confirmed: true, ...(reactivating && { mode: "reactivate" }) },
        );
        listId = list.listId;
        if (!created) {
          const heads = await pricePages<SalesPriceRuleRevision>(base + "/rules?" + ruleQuery(articleId, currency, unit), new AbortController().signal);
          const fresh = heads.filter((row) => !row.archived && row.validFrom <= on && (!row.validUntil || row.validUntil >= on));
          currentSlot = fixedSlot({ heads, effective: fresh }, { ...target, listId }, on);
          if (currentSlot.current || currentSlot.unavailable) {
            setError(L("Eine Standardpreisliste mit einem Artikelpreis ist bereits vorhanden. Verwirf den Entwurf und prüfe den aktuellen Preis.", "A default price list with an article price already exists. Discard the draft and check the current price."));
            onConflict();
            return;
          }
        }
        setSetupListId(listId);
        setListConfirmation(false);
      }
      const ruleId = current?.ruleId ?? await newRuleId([
        "orbit-article-fixed-price", projectId, articleId, unit, currency, target.kind, listId,
        ...(target.groupId ? [target.groupId] : []), currentSlot.previousIds ?? [],
      ]);
      const candidate = salesPriceRuleInput.safeParse({
        ruleId,
        expectedVersion: current?.version ?? null,
        requestId,
        scope: target.groupId ? "group" : listId ? "list" : "standard",
        articleId, listId, currency, unitCode: unit,
        customerId: null, groupId: target.groupId ?? null, archived: false,
        validFrom: on, validUntil: current?.validUntil ?? null,
        priority: current?.priority ?? 0,
        value: changedValue(current, target.kind, resolvedNet),
      });
      if (!candidate.success) {
        setError(L("Die Preisrevision ist ungültig.", "The price revision is invalid."));
        return;
      }
      await post(endpoint + "/preview", candidate.data);
      setReviewed({ rule: candidate.data, amountKey });
    } catch (reason) {
      showError(reason);
    } finally {
      reportPending(false);
    }
  }

  async function publish() {
    if (!canPublish || !reviewed || inFlight.current) return;
    if (on !== today()) {
      onConflict();
      return;
    }
    reportPending(true);
    setError("");
    let succeeded = false;
    try {
      await post<SalesPriceRuleRevision>(endpoint + "/publish", reviewed.rule);
      succeeded = true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "SALES_MARGIN_REVIEW_REQUIRED") setGoverned(true);
      else showError(reason);
    } finally {
      reportPending(false);
    }
    if (succeeded) published();
  }

  return (
    <form className={styles.card} aria-label={title} onSubmit={(event) => void review(event)}>
      <div className={styles.rowHeader}>
        <h3>{title}</h3>
        {source && <SourceLabel source={source} L={L} />}
      </div>
      <div className={grossLabel ? styles.priceFields : undefined}>
        <Field name={netLabel}>
          <Input inputMode="decimal" maxLength={17} readOnly={disabled}
            value={amountBasis === "net" && dirty ? entered : priceInputText(net, locale, precise)}
            placeholder={L("Kein Festpreis", "No fixed price")}
            onChange={(event) => edit("net", event.target.value)} />
        </Field>
        {grossLabel && (
          <Field name={grossLabel}>
            <Input inputMode="decimal" maxLength={17} readOnly={disabled || !hasTax}
              onFocus={() => setGrossFocused(true)} onBlur={() => setGrossFocused(false)}
              value={amountBasis === "gross" ? entered : priceInputText(calculatedGross ?? "", locale, precise)}
              placeholder={hasTax ? L("Kein Festpreis", "No fixed price") : L("Steuersatz erforderlich", "VAT rate required")}
              onChange={(event) => edit("gross", event.target.value)} />
          </Field>
        )}
      </div>
      {input?.basis === "gross" && converted?.gross && normalized && decimalToMicros(converted.gross) !== decimalToMicros(normalized) && (
        <small>{L("Bruttopreis nach Währungsrundung", "Gross price after currency rounding")} · {formatPrice(converted.gross, currency, locale, true)}</small>
      )}
      {quote && source && (quote.status === "resolved" || !setupRequired) && <ResolvedPriceDetails {...{ quote, source, currency, locale, L }} />}
      {setupRequired && (
        <Alert kind="info">{needsSetupPermission
          ? L("Für den ersten Standardpreis muss eine berechtigte Person eine zentrale Standardpreisliste einrichten.", "An authorized user must set up a central default price list before the first standard price can be saved.")
          : reactivating
            ? L("Die Standardpreisliste ist inaktiv. Du kannst sie mit deiner ersten Preiseingabe reaktivieren.", "The default price list is inactive. You can reactivate it while entering your price.")
            : L("Gib den ersten Standard-VK ein. Du kannst die passende Standardpreisliste anschließend hier einrichten.", "Enter the first standard price. You can then set up its default price list here.")}</Alert>
      )}
      {listConfirmation && !disabled && (
        <div className={styles.card} role="group" aria-label={L("Standardpreisliste bestätigen", "Confirm default price list")}>
          <p>{reactivating
            ? L("Die vorhandene Standardpreisliste wird für dieses Projekt reaktiviert.", "The existing default price list will be reactivated for this project.")
            : L("Für dieses Projekt wird eine zentrale Standardpreisliste eingerichtet, wenn noch keine vorhanden ist.", "A central default price list will be set up for this project if one does not already exist.")}</p>
          <p>{L("Währung und Preiseinheit", "Currency and pricing unit")} · {currency} / {unitName}</p>
          <Button type="button" size="sm" onClick={() => void review(undefined, true)}>
            {reactivating ? L("Reaktivierung bestätigen und Preis prüfen", "Confirm reactivation and review price")
              : L("Standardpreisliste bestätigen und Preis prüfen", "Confirm default price list and review price")}
          </Button>
        </div>
      )}
      {unavailable === "campaign" && <small>{L("Ein Aktionspreis ist wirksam. Öffne zur Bearbeitung die erweiterten Preisregeln.", "A campaign price is in effect. Open advanced price rules to edit it.")}</small>}
      {unavailable === "scheduled" && <small>{L("Für diesen Preis ist eine Revision geplant. Öffne zur Bearbeitung die erweiterten Preisregeln.", "A revision is scheduled for this price. Open advanced price rules to edit it.")}</small>}
      {unavailable === "ambiguous" && <small>{L("Für diesen Preis gibt es mehrere aktive Regeln. Öffne zur Bearbeitung die erweiterten Preisregeln.", "Multiple active rules apply to this price. Open advanced price rules to edit them.")}</small>}
      {unavailable === "listChanged" && <Alert kind="warning">{L("Die Preisgruppe oder Preisliste ist nicht mehr verfügbar. Verwirf den Entwurf und prüfe die aktuellen Preisregeln.", "The price group or list is no longer available. Discard the draft and check the current price rules.")}</Alert>}
      {stale && <Alert kind="warning">{L("Die aktuelle Preisrevision hat sich geändert. Verwirf den Entwurf und prüfe den aktuellen Preis.", "The current price revision has changed. Discard the draft and check the current price.")}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      {dirty && (
        <div className="flex flex-wrap gap-2">
          {!listConfirmation && <Button type="submit" size="sm" disabled={disabled || stale || (input?.basis === "gross" && !hasTax)}>
            {setupRequired
              ? reactivating ? L("Standardpreisliste reaktivieren", "Reactivate default price list") : L("Ersten Standardpreis einrichten", "Set up first standard price")
              : L("Änderung prüfen", "Review change")}
          </Button>}
          {canPublish && !governed && (
            <Button type="button" size="sm" onClick={() => void publish()}>
              {L("Preisrevision freigeben", "Publish price revision")}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={reset}>
            {L("Änderung verwerfen", "Discard change")}
          </Button>
        </div>
      )}
      {validReview && !governed && (
        <small role="status">{capabilities.approve
          ? L("Preisrevision geprüft.", "Price revision reviewed.")
          : L("Preisrevision geprüft. Für die Freigabe ist eine weitere Berechtigung erforderlich.", "Price revision reviewed. Publishing requires additional permission.")}</small>
      )}
      {awaitingPublication && governed && reviewed && (
        <GovernedPriceActions {...{ projectId, L }} rule={reviewed.rule} onPending={reportPending} onPublished={published} />
      )}
    </form>
  );
}

type DisplayPrice = {
  key: string;
  name: string;
  target: PriceTarget;
  quote?: PricingQuote;
  source?: PriceSource;
};

export function ArticleDirectSalesPrices({
  article, projectId, locale, context, capabilities, revision, onChanged, onDraftStateChange, onPreviewTaxChange,
  currencyOverride, onCurrencyChanged, showSummary = false, canReadPurchase = false, lockContext = false, units,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; context: PricingContext;
  capabilities: PricingCapabilities; revision: number; onChanged: () => void;
  onDraftStateChange?: (draft: DraftState) => void; onPreviewTaxChange?: (basisPoints?: number) => void;
  currencyOverride?: PricingContext["currency"]; onCurrencyChanged: (currency: PricingContext["currency"]) => void;
  showSummary?: boolean; canReadPurchase?: boolean; lockContext?: boolean; units?: readonly InventoryUnit[];
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const base = pricePath(projectId);
  const [page, setPage] = useState(1);
  const [precise, setPrecise] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState(false);
  const [taxMode, setTaxMode] = useState<TaxInput["taxMode"]>("automatic");
  const [taxCountryCode, setTaxCountryCode] = useState<string>();
  const [taxOn, setTaxOn] = useState<string>();
  const [manualTaxText, setManualTaxText] = useState("");
  const manualTax = parsePricingTax(manualTaxText);
  const invalidManual = taxMode === "manual" && manualTax === null;
  const taxInput = useMemo<TaxInput>(() => ({
    taxMode, taxCountryCode, taxOn,
    ...(taxMode === "manual" && manualTax != null && { manualTaxBasisPoints: manualTax }),
  }), [taxMode, taxCountryCode, taxOn, manualTax]);
  const taxKey = JSON.stringify(taxInput);
  const search = new URLSearchParams({ page: String(page) });
  if (currencyOverride) search.set("currency", currencyOverride);
  search.set("taxMode", taxInput.taxMode);
  if (taxInput.taxCountryCode) search.set("taxCountryCode", taxInput.taxCountryCode);
  if (taxInput.taxOn) search.set("taxOn", taxInput.taxOn);
  if (taxInput.manualTaxBasisPoints !== undefined) search.set("manualTaxBasisPoints", String(taxInput.manualTaxBasisPoints));
  const path = base + "/articles/" + article.id + "/overview?" + search;
  const scopeKey = [base, article.id, currencyOverride, page].join("/");
  const requested = [path, revision, retry].join("\n");
  const [response, setResponse] = useState<{ key: string; taxKey: string; data: DirectPriceData }>();
  const [settled, setSettled] = useState<{ key: string; error?: Error }>();
  const [pinned, setPinned] = useState<Record<string, DisplayPrice>>({});
  const drafts = useRef(new Map<string, DraftState>());

  useEffect(() => {
    if (!capabilities.sales) return;
    const controller = new AbortController();
    loadDirectPrices(path, base, article.id, capabilities.conditions, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setResponse({ key: scopeKey, taxKey, data });
        setSettled({ key: requested });
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ key: requested, error: reason instanceof Error ? reason : new Error("Request failed") });
      },
    );
    return () => controller.abort();
  }, [article.id, base, capabilities.conditions, capabilities.sales, path, requested, scopeKey, taxKey]);

  function updateDraft(row: DisplayPrice, state: DraftState) {
    if (state.dirty || state.saving) drafts.current.set(row.key, state);
    else drafts.current.delete(row.key);
    setPinned((previous) => {
      if (state.dirty || state.saving) return previous[row.key] ? previous : { ...previous, [row.key]: row };
      if (!previous[row.key]) return previous;
      const next = { ...previous };
      delete next[row.key];
      return next;
    });
    const all = [...drafts.current.values()];
    onDraftStateChange?.({
      dirty: all.some((draft) => draft.dirty),
      saving: all.some((draft) => draft.saving),
    });
  }

  if (!capabilities.sales) return null;
  const data = scopeKey === response?.key ? response.data : undefined;
  const loading = requested !== settled?.key;
  const error = requested === settled?.key ? settled.error : undefined;
  const overview = data?.overview;
  const currency = overview?.currency ?? currencyOverride ?? context.currency;
  const unit = overview ? overview.unit : articleSaleUnits(article)[0];
  const unitName = unit ? formatPriceUnit(unit, locale, units?.find(({ code }) => code === unit)) : "";
  const updatingTax = Boolean(overview && taxKey !== response?.taxKey);
  const effectiveTax = updatingTax || invalidManual ? null : overview?.taxBasisPoints ?? null;
  function freshQuote(quote: PricingQuote | undefined) {
    return (updatingTax || invalidManual) && quote?.status === "resolved" ? { ...quote, unitGross: null } : quote;
  }
  const on = overview?.on ?? today();
  const canEdit = article.master.lifecycle !== "archived";
  const shared = {
    articleId: article.id, projectId, locale, unit: unit ?? "", unitName, currency, on, precise,
    effectiveTax, taxInput,
    refreshPending: loading || Boolean(error) || invalidManual,
    capabilities: canEdit ? capabilities : { ...capabilities, prepare: false, approve: false },
    onConflict: () => setRetry((value) => value + 1),
    onPublished: () => {
      setNotice(true);
      onChanged();
    },
  };
  const standard: DisplayPrice = {
    key: "standard",
    name: L("Standard-VK", "Standard selling price"),
    target: { kind: "price", listId: overview?.standardList?.listId },
    quote: freshQuote(overview?.standard),
    source: overview?.standardSource,
  };
  const listsAndGroups: DisplayPrice[] = [
    ...(overview?.groups.items.map((row) => ({
      key: "group:" + row.id, name: row.name, target: { kind: "price" as const, groupId: row.id }, quote: freshQuote(row.quote), source: row.source,
    })) ?? []),
    ...(overview?.lists.items
      .filter(({ list }) => list.listId !== standard.target.listId)
      .map(({ list, quote, source }) => ({
        key: "list:" + list.listId, name: list.name, target: { kind: "price" as const, listId: list.listId }, quote: freshQuote(quote), source,
      })) ?? []),
  ];
  const additional = new Map(listsAndGroups.map((row) => [row.key, row]));
  for (const [key, row] of Object.entries(pinned)) {
    if ((key.startsWith("group:") || key.startsWith("list:")) && !additional.has(key)) additional.set(key, row);
  }
  const pages = overview ? Math.max(Math.ceil(overview.groups.total / overview.groups.pageSize), Math.ceil(overview.lists.total / overview.lists.pageSize)) : 0;
  const locked = drafts.current.size > 0;
  const standardTarget = pinned.standard?.target.listId && pinned.standard.target.listId !== standard.target.listId
    ? pinned.standard.target : standard.target;
  const standardChanged = standardTarget.listId !== standard.target.listId;
  const setup = overview?.standardListStatus === "missing" || overview?.standardListStatus === "inactive"
    ? overview.standardListStatus : undefined;
  const standardUnavailable = overview?.standardListStatus === "scheduled";
  const standardSlot: FixedSlot = data && standardTarget.listId ? fixedSlot(data, standardTarget, on) : {};
  if (data && standard.quote?.status === "resolved" && !standardSlot.unavailable) {
    const winningRevision = standard.quote.evidence?.rule?.id;
    const winner = data.effective.find(({ id }) => id === winningRevision);
    if (winner?.value.kind === "price" && winner.value.campaign) standardSlot.unavailable = "campaign";
  }

  return (
    <section className="work-stack" aria-label={L("Direkte Verkaufspreise", "Direct sales prices")}>
      {showSummary && overview && <ArticlePricingSummary {...{ projectId, locale, canReadPurchase, revision }}
        articleId={article.id} sales calculation={capabilities.calculation} quote={standard.quote}
        updatingTax={updatingTax} unitName={unitName}
        context={{ on, currency, quantity: "1", unit: unit ?? undefined, manualTaxBasisPoints: effectiveTax ?? undefined }} />}
      {notice && <Alert kind="success">{L("Die Preisrevision ist freigegeben.", "The price revision is published.")}</Alert>}
      <div className={styles.rowHeader}>
        <h3>{L("Verkaufspreise", "Sales prices")}</h3>
        <span>{unit && <>{L("Preiseinheit", "Pricing unit")} · {unitName}</>}</span>
        <fieldset className={styles.priceCurrency} disabled={locked || lockContext || loading}>
          <Field name={L("Preiswährung", "Price currency")}>
            <PricingCurrencySelect value={currency} onChange={(value) => {
              setPage(1);
              setNotice(false);
              onCurrencyChanged(value);
            }} />
          </Field>
        </fieldset>
        <Button type="button" size="sm" variant="outline" aria-pressed={precise} onClick={() => setPrecise(!precise)}>
          {L("Mehr Nachkommastellen", "More decimal places")}
        </Button>
      </div>
      <ArticlePriceTaxControls
        locale={locale} mode={taxMode} countryCode={taxCountryCode ?? overview?.taxPreview?.countryCode ?? ""}
        on={taxOn ?? overview?.taxPreview?.on ?? today()} manualText={manualTaxText}
        invalidManual={invalidManual} status={updatingTax ? undefined : overview?.taxPreview?.status} basisPoints={effectiveTax}
        updating={loading && !error} disabled={[...drafts.current.values()].some(({ saving }) => saving)}
        onMode={(mode) => {
          setTaxMode(mode);
          if (mode === "manual") {
            const fallback = overview?.configuredTaxBasisPoints;
            if (manualTaxText === "" && fallback != null) {
              setManualTaxText(formatPriceQuantity(String(fallback / 100), locale));
              onPreviewTaxChange?.(fallback);
            } else onPreviewTaxChange?.(manualTax ?? undefined);
          } else onPreviewTaxChange?.(undefined);
        }}
        onCountry={(country) => setTaxCountryCode(country || undefined)}
        onDate={(date) => setTaxOn(date || undefined)}
        onManualText={(text) => {
          setManualTaxText(text);
          const rate = parsePricingTax(text);
          if (rate !== null) onPreviewTaxChange?.(rate);
        }}
      />
      {loading && !data && <Loading label={L("Verkaufspreise werden geladen …", "Loading selling prices…")} />}
      {error && <InventoryRequestError {...{ error, locale }} retry={shared.onConflict} />}
      {data && overview && (
        <>
          {!unit && <Alert kind="info">{L("Lege in den Stammdaten zuerst eine Artikeleinheit fest.", "Set the article's unit in master data first.")}</Alert>}
          {standardUnavailable && <Alert kind="info">{L("Eine Revision der Standardpreisliste ist geplant. Öffne zur Bearbeitung die erweiterten Preisregeln.", "A default price list revision is scheduled. Open advanced price rules to edit it.")}</Alert>}
          {overview.discountGroups.length > 0 && (
            <div className={styles.meta}>
              <span>{L("Zugeordnete Rabattgruppen", "Assigned discount groups")}</span>
              {overview.discountGroups.map((group) => <Badge key={group.id} tone="neutral">{group.name}</Badge>)}
            </div>
          )}
          {unit && <>
            {(standardTarget.listId || setup || pinned.standard) && (
              <DirectPriceForm {...shared} key={scopeKey + ":standard"} target={standardTarget} title={standard.name}
                netLabel={L("Standard-VK netto", "Standard selling price (net)")}
                grossLabel={L("Standard-VK brutto", "Standard selling price (gross)")}
                setup={setup} previewFixedGross quote={standard.quote} source={standard.source}
                slot={standardChanged || standardUnavailable ? { unavailable: "listChanged" } : standardSlot}
                onDraftChange={(state) => updateDraft(standard, state)} />
            )}
            {[true, false].map((group) => {
              const rows = [...additional.values()].filter((row) => Boolean(row.target.groupId) === group);
              if (!rows.length) return null;
              const title = group ? L("Kundengruppenpreise", "Customer group prices") : L("Weitere Preislisten", "Additional price lists");
              const caps = group
                ? { ...shared.capabilities, prepare: canEdit && capabilities.conditionPrepare === true }
                : shared.capabilities;
              return (
                <section key={String(group)} className="work-stack" aria-label={title}>
                  <h4>{title}</h4>
                  <div className={styles.priceRows}>
                    {rows.map((row) => {
                      const removed = !listsAndGroups.some(({ key }) => key === row.key);
                      return (
                        <DirectPriceForm {...shared} capabilities={caps} key={scopeKey + row.key} target={row.target} title={row.name}
                          netLabel={L("VK netto", "Selling price (net)")} grossLabel={L("VK brutto", "Selling price (gross)")}
                          quote={row.quote} source={row.source} slot={removed ? { unavailable: "listChanged" } : fixedSlot(data, row.target, on)}
                          onDraftChange={(state) => updateDraft(row, state)} />
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {pages > 1 && <nav className={styles.meta} aria-label={L("Seiten der Preisgruppen", "Price group pages")}>
              <Button variant="outline" type="button" size="sm" disabled={locked || loading || page <= 1} onClick={() => setPage(page - 1)}>{L("Zurück", "Previous")}</Button>
              <span>{L("Seite", "Page")} {page} / {pages}</span>
              <Button variant="outline" type="button" size="sm" disabled={locked || loading || page >= pages} onClick={() => setPage(page + 1)}>{L("Weiter", "Next")}</Button>
            </nav>}
            <div className={styles.priceRows}>
              <DirectPriceForm {...shared} key={scopeKey + ":retail"} target={{ kind: "retail" }}
                title={L("UVP", "Recommended retail price")} netLabel={L("UVP netto", "Recommended retail price (net)")}
                slot={fixedSlot(data, { kind: "retail" }, on)}
                onDraftChange={(state) => updateDraft({ key: "retail", name: "", target: { kind: "retail" } }, state)} />
              <DirectPriceForm {...shared} key={scopeKey + ":floor"} target={{ kind: "floor" }}
                title={L("Mindest-VK", "Minimum selling price")} netLabel={L("Mindest-VK netto", "Minimum selling price (net)")}
                slot={fixedSlot(data, { kind: "floor" }, on)}
                onDraftChange={(state) => updateDraft({ key: "floor", name: "", target: { kind: "floor" } }, state)} />
            </div>
          </>}
        </>
      )}
    </section>
  );
}
