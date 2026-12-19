"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { GovernedPriceActions } from "@/components/erp/sales-price-review";
import { PricingField as Field, pricingControl } from "@/components/erp/sales-pricing-editors";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { convert, decimalToMicros, formatMicros, roundHalfEven } from "../../../../../packages/money/src/index";
import {
  salesPositiveDecimal,
  salesPriceRuleInput,
  type SalesPriceListRevision,
  type SalesPriceRuleInput,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import type { ArticleDetail } from "./api";
import {
  articleSaleUnits,
  parsePricingTax,
  pricePath,
  type PricingCapabilities,
  type PricingContext,
  type PricingLocale,
} from "./article-pricing-context";
import { InventoryRequestError } from "./inventory-request-error";
import styles from "./article-pricing.module.css";

type DirectKind = "price" | "retail" | "floor";
type PricePage<T> = { items: T[]; total: number; pageSize: number };
type DirectPriceData = {
  lists: SalesPriceListRevision[];
  heads: SalesPriceRuleRevision[];
  effective: SalesPriceRuleRevision[];
};
type DraftState = { dirty: boolean; saving: boolean };
type FixedSlot = {
  current?: SalesPriceRuleRevision;
  unavailable?: "scheduled" | "ambiguous" | "complex" | "listChanged";
  previousIds?: string[];
};
type SalesPriceDraft = { basis: "net" | "gross"; text: string; versionKey: string; requestId: string };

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

async function loadDirectPrices(base: string, articleId: string, currency: string, unit: string, on: string, signal: AbortSignal): Promise<DirectPriceData> {
  const listQuery = new URLSearchParams({ currency, on });
  const ruleQuery = new URLSearchParams({ articleId, currency, unitCode: unit });
  const rules = base + "/rules?" + ruleQuery;
  const [lists, heads] = await Promise.all([
    pricePages<SalesPriceListRevision>(base + "/lists?" + listQuery, signal),
    pricePages<SalesPriceRuleRevision>(rules, signal),
  ]);
  const effective = heads.some((row) => row.validFrom > on)
    ? await pricePages<SalesPriceRuleRevision>(rules + "&on=" + on + "&archived=false", signal)
    : heads.filter((row) => !row.archived && (!row.validUntil || row.validUntil >= on));
  return { lists, heads, effective };
}

function fixedSlot(data: DirectPriceData, kind: DirectKind, listId: string | null, on: string): FixedSlot {
  const isMatch = (row: SalesPriceRuleRevision) => (
    row.scope === (kind === "price" ? "list" : "standard") &&
    row.listId === listId &&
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
const toInput = (text: string, locale: Locale) => locale === "de" ? text.replace(".", ",") : text;

function grossToNet(gross: string, basis: number) {
  const numerator = decimalToMicros(gross) * 10_000n;
  const denominator = 10_000n + BigInt(basis);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator * 2n;
  const roundUp = remainder > denominator || (remainder === denominator && quotient % 2n === 1n);
  return formatMicros(quotient + (roundUp ? 1n : 0n), 6);
}

function netToGross(net: string, basis: number, currency: PricingContext["currency"]) {
  const decimals = currency === "USDC" ? 6 : 2;
  const unitNet = roundHalfEven(decimalToMicros(net), decimals);
  const unitTax = convert(unitNet, String(basis / 10_000), decimals);
  return formatMicros(unitNet + unitTax, decimals);
}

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

function DirectPriceForm({
  articleId, projectId, locale, unit, currency, on, kind, slot, listId = null, title,
  netLabel, gross = false, explicitTax, refreshPending, capabilities, onDraftChange, onPublished, onConflict,
}: {
  articleId: string; projectId: string; locale: Locale; unit: string;
  currency: PricingContext["currency"]; on: string; kind: DirectKind; slot: FixedSlot;
  listId?: string | null; title: string; netLabel: string; gross?: boolean; explicitTax?: number;
  refreshPending: boolean; capabilities: PricingCapabilities;
  onDraftChange: (draft: DraftState) => void; onPublished: (tax?: number) => void; onConflict: () => void;
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const endpoint = pricePath(projectId) + "/rules";
  const { current, unavailable } = slot;
  const versionKey = current ? current.ruleId + ":" + current.version : "new";
  const currentNet = current && "net" in current.value ? current.value.net : "";
  const [input, setInput] = useState<SalesPriceDraft>();
  const [tax, setTax] = useState<string>();
  const [reviewed, setReviewed] = useState<SalesPriceRuleInput>();
  const [governed, setGoverned] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const dirtyRef = useRef(false);
  const [error, setError] = useState("");
  const displayedTax = tax ?? (explicitTax === undefined ? "" : toInput(String(explicitTax / 100), locale));
  const taxBasis = parsePricingTax(displayedTax);
  const hasTax = typeof taxBasis === "number";
  const parsedGross = input?.basis === "gross" ? salesPositiveDecimal.safeParse(inputAmount(input.text)) : undefined;
  const net = input?.basis === "gross"
    ? parsedGross?.success && hasTax ? grossToNet(parsedGross.data, taxBasis) : ""
    : input?.text ?? currentNet;
  const normalizedNet = salesPositiveDecimal.safeParse(inputAmount(net));
  const calculatedGross = normalizedNet.success && hasTax ? netToGross(normalizedNet.data, taxBasis, currency) : "";
  const stale = Boolean(input && input.versionKey !== versionKey);
  const disabled = !capabilities.prepare || Boolean(unavailable) || busy || refreshPending;
  const reviewedNet = reviewed && "net" in reviewed.value ? reviewed.value.net : undefined;
  const validReview = reviewed?.validFrom === on && normalizedNet.success && reviewedNet === normalizedNet.data;
  const awaitingPublication = capabilities.approve && capabilities.prepare && !unavailable && !stale && validReview;
  const canPublish = awaitingPublication && !busy && !refreshPending;
  const dirty = Boolean(input);

  function reportPending(pending: boolean) {
    inFlight.current = pending;
    setBusy(pending);
    onDraftChange({ dirty: dirtyRef.current, saving: pending });
  }

  function edit(basis: SalesPriceDraft["basis"], text: string) {
    dirtyRef.current = true;
    setInput({ basis, text, versionKey: input?.versionKey ?? versionKey, requestId: crypto.randomUUID() });
    setReviewed(undefined);
    setGoverned(false);
    setError("");
    onDraftChange({ dirty: true, saving: false });
  }

  function reset() {
    dirtyRef.current = false;
    setInput(undefined);
    setReviewed(undefined);
    setGoverned(false);
    setError("");
    onDraftChange({ dirty: false, saving: inFlight.current });
  }

  function published() {
    reset();
    onPublished(input?.basis === "gross" && hasTax ? taxBasis : undefined);
  }

  function showError(reason: unknown) {
    if (reason instanceof ApiError && reason.code === "VERSION_CONFLICT") {
      setReviewed(undefined);
      setError(L(
        "Der Preis wurde zwischenzeitlich geändert.",
        "The price changed while you were editing.",
      ));
      onConflict();
    } else {
      setError(reason instanceof ApiError ? reason.message : L(
        "Die Preisrevision konnte nicht verarbeitet werden.",
        "The price revision could not be processed.",
      ));
    }
  }

  async function review(event: FormEvent) {
    event.preventDefault();
    if (disabled || inFlight.current || stale || !input) return;
    if (on !== today()) {
      onConflict();
      return;
    }
    if (!normalizedNet.success || (input.basis === "gross" && !hasTax)) {
      setError(L("Gib einen gültigen positiven Preis ein.", "Enter a valid positive price."));
      return;
    }
    reportPending(true);
    setError("");
    setReviewed(undefined);
    setGoverned(false);
    try {
      const ruleId = current?.ruleId ?? await newRuleId([
        "orbit-article-fixed-price", projectId, articleId, unit, currency, kind, listId, slot.previousIds,
      ]);
      const candidate = salesPriceRuleInput.safeParse({
        ruleId,
        expectedVersion: current?.version ?? null,
        requestId: input.requestId,
        scope: kind === "price" ? "list" : "standard",
        articleId, listId, currency, unitCode: unit,
        customerId: null, groupId: null, archived: false,
        validFrom: on, validUntil: current?.validUntil ?? null,
        priority: current?.priority ?? 0,
        value: changedValue(current, kind, normalizedNet.data),
      });
      if (!candidate.success) {
        setError(L("Die Preisrevision ist ungültig.", "The price revision is invalid."));
        return;
      }
      await post(endpoint + "/preview", candidate.data);
      setReviewed(candidate.data);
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
      await post<SalesPriceRuleRevision>(endpoint + "/publish", reviewed);
      succeeded = true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "SALES_MARGIN_REVIEW_REQUIRED") {
        setGoverned(true);
      } else {
        showError(reason);
      }
    } finally {
      reportPending(false);
    }
    if (succeeded) published();
  }

  return (
    <form className={styles.card} aria-label={title} onSubmit={(event) => void review(event)}>
      <h3>{title}</h3>
      <div className={gross ? "grid gap-3 sm:grid-cols-3" : "grid gap-3 sm:grid-cols-2"}>
        <Field name={netLabel}>
          <Input inputMode="decimal" maxLength={17} readOnly={disabled}
            value={input?.basis === "net" ? input.text : toInput(net, locale)}
            placeholder={L("Kein Festpreis", "No fixed price")}
            onChange={(event) => edit("net", event.target.value)} />
        </Field>
        {gross && (
          <>
            <Field name={L("Standard-VK brutto", "Standard selling price (gross)")}>
              <Input inputMode="decimal" maxLength={17} readOnly={disabled || !hasTax}
                value={input?.basis === "gross" ? input.text : toInput(calculatedGross, locale)}
                placeholder={hasTax ? L("Kein Festpreis", "No fixed price") : L("Steuersatz eingeben", "Enter VAT rate")}
                onChange={(event) => edit("gross", event.target.value)} />
            </Field>
            <Field name={L("Steuersatz (%)", "VAT rate (%)")}>
              <Input inputMode="decimal" maxLength={6} readOnly={busy}
                aria-invalid={taxBasis === null} value={displayedTax}
                onChange={(event) => {
                  setTax(event.target.value);
                  if (input?.basis === "gross") {
                    setInput({ ...input, requestId: crypto.randomUUID() });
                    setReviewed(undefined);
                    setGoverned(false);
                    setError("");
                  }
                }} />
            </Field>
          </>
        )}
      </div>
      {parsedGross?.success && calculatedGross && decimalToMicros(parsedGross.data) !== decimalToMicros(calculatedGross) && (
        <small>{L("Bruttopreis nach Währungsrundung", "Gross price after currency rounding")}{": "}{toInput(calculatedGross, locale)} {currency}</small>
      )}
      {unavailable === "scheduled" && (
        <small>{L("Für diesen Preis ist eine Revision geplant. Öffne zur Bearbeitung die erweiterten Preisregeln.", "A revision is scheduled for this price. Open advanced price rules to edit it.")}</small>
      )}
      {unavailable === "ambiguous" && (
        <small>{L("Für diesen Preis gibt es mehrere aktive Regeln. Öffne zur Bearbeitung die erweiterten Preisregeln.", "Multiple active rules apply to this price. Open advanced price rules to edit them.")}</small>
      )}
      {unavailable === "listChanged" && (
        <Alert kind="warning">{L("Die Preisliste ist für diese Eingabe nicht mehr verfügbar. Verwirf den Entwurf und prüfe die aktive Liste.", "This price list is no longer available for this edit. Discard the draft and check the active list.")}</Alert>
      )}
      {unavailable === "complex" && (
        <small>{L("Dieser Preis wird über die erweiterten Preisregeln gepflegt.", "Manage this price in the advanced price rules.")}</small>
      )}
      {stale && <Alert kind="warning">{L("Die aktuelle Preisrevision hat sich geändert. Verwirf den Entwurf und prüfe den aktuellen Preis.", "The current price revision has changed. Discard the draft and check the current price.")}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      {dirty && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={disabled || stale || (input?.basis === "gross" && !hasTax)}>
            {L("Änderung prüfen", "Review change")}
          </Button>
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
        <GovernedPriceActions {...{ projectId, L }} rule={reviewed} onPending={reportPending} onPublished={published} />
      )}
    </form>
  );
}

export function ArticleDirectSalesPrices({
  article, projectId, locale, context, capabilities, revision, onChanged, onDraftStateChange, onTaxConfirmed, quick,
}: {
  article: ArticleDetail; projectId: string; locale: Locale; context: PricingContext;
  capabilities: PricingCapabilities; revision: number; onChanged: () => void;
  onDraftStateChange?: (draft: DraftState) => void;
  onTaxConfirmed?: (basisPoints: number) => void;
  quick?: {
    // The native Quick quote identifies the simple revision it permits editing.
    editableRevisionId: string | null | undefined;
    loading: boolean;
    refreshQuote: () => void;
  };
}) {
  const L: PricingLocale = (de, en) => locale === "de" ? de : en;
  const unit = articleSaleUnits(article)[0]!;
  const { currency } = context;
  const on = today();
  const base = pricePath(projectId);
  const key = [base, article.id, unit, currency].join("/");
  const [retry, setRetry] = useState(0);
  const requested = [key, on, revision, retry].join(":");
  const [response, setResponse] = useState<{ key: string; data: DirectPriceData }>();
  const [settled, setSettled] = useState<{ key: string; error?: Error }>();
  const [selection, setSelection] = useState("");
  const [notice, setNotice] = useState(false);
  const [standardDraftList, setStandardDraftList] = useState<SalesPriceListRevision>();
  const [additionalDraftList, setAdditionalDraftList] = useState<SalesPriceListRevision>();
  const drafts = useRef(new Map<string, DraftState>());

  useEffect(() => {
    if (!capabilities.sales) return;
    const controller = new AbortController();
    loadDirectPrices(base, article.id, currency, unit, on, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setResponse({ key, data });
        setSettled({ key: requested });
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ key: requested, error: reason instanceof Error ? reason : new Error("Request failed") });
      },
    );
    return () => controller.abort();
  }, [article.id, base, capabilities.sales, currency, key, on, requested, unit]);

  function updateDraft(kind: string, state: DraftState) {
    if (state.dirty || state.saving) drafts.current.set(kind, state);
    else drafts.current.delete(kind);
    const all = [...drafts.current.values()];
    onDraftStateChange?.({
      dirty: all.some((draft) => draft.dirty),
      saving: all.some((draft) => draft.saving),
    });
  }

  if (!capabilities.sales) return null;
  const data = key === response?.key ? response.data : undefined;
  const loading = requested !== settled?.key;
  const error = requested === settled?.key ? settled.error : undefined;
  const standards = data?.lists.filter((list) => list.standard) ?? [];
  const standard = standards.length === 1 ? standards[0] : undefined;
  const additional = data?.lists.filter((list) => !list.standard) ?? [];
  const activeAdditional = additional.find((list) => list.listId === selection) ?? additional[0];
  const selected = additionalDraftList ?? activeAdditional;
  const standardTarget = standardDraftList ?? standard;
  const standardSlot = standardTarget && data ? fixedSlot(data, "price", standardTarget.listId, on) : undefined;
  const quickMismatch = quick && standardSlot && (standardSlot.current?.id ?? null) !== quick.editableRevisionId;
  const standardChanged = standardTarget?.listId !== standard?.listId;
  const additionalChanged = selected && !additional.some(({ listId }) => listId === selected.listId);
  const shared = {
    articleId: article.id, projectId, locale, unit, currency, on,
    refreshPending: loading || Boolean(error) || quick?.loading === true,
    capabilities: article.master.lifecycle === "archived"
      ? { ...capabilities, prepare: false, approve: false } : capabilities,
    onConflict: () => {
      setRetry((value) => value + 1);
      quick?.refreshQuote();
    },
    onPublished: (tax?: number) => {
      setNotice(true);
      if (tax !== undefined) onTaxConfirmed?.(tax);
      onChanged();
    },
  };

  return (
    <section className="work-stack" aria-label={L("Direkte Verkaufspreise", "Direct sales prices")}>
      {!quick && (
        <div className={styles.rowHeader}>
          <strong>{L("Verkaufspreise", "Sales prices")}</strong>
          <span>{currency} / {unit}</span>
        </div>
      )}
      {notice && <Alert kind="success">{L("Die Preisrevision ist freigegeben.", "The price revision is published.")}</Alert>}
      {loading && !data && <Loading label={L("Verkaufspreise werden geladen …", "Loading selling prices…")} />}
      {error && <InventoryRequestError {...{ error, locale }} retry={() => setRetry((value) => value + 1)} />}
      {data && (
        <>
          {standardTarget && standardSlot ? (
            <DirectPriceForm {...shared} key={key + standardTarget.listId} kind="price" listId={standardTarget.listId}
              title={L("Standard-VK", "Standard selling price")} netLabel={L("Standard-VK netto", "Standard selling price (net)")}
              gross={!quick} explicitTax={context.manualTaxBasisPoints}
              slot={{
                ...standardSlot,
                unavailable: standardChanged ? "listChanged" : standardSlot.unavailable ?? (quickMismatch ? "complex" : undefined),
              }}
              onDraftChange={(state) => {
                setStandardDraftList(state.dirty || state.saving ? standardTarget : undefined);
                updateDraft("standard", state);
              }} />
          ) : (
            <Alert>{standards.length > 1
              ? L("Für diese Währung gibt es mehrere Standardpreislisten. Prüfe die erweiterten Preisregeln.", "Multiple default price lists exist for this currency. Check advanced price rules.")
              : L("Für diese Währung gibt es keine aktive Standardpreisliste.", "There is no active default price list for this currency.")}</Alert>
          )}
          {!quick && selected && (
            <div className="work-stack">
              <Field name={L("Weitere Verkaufspreisliste", "Additional sales price list")}>
                <select className={pricingControl} value={selected.listId}
                  disabled={loading || Boolean(additionalDraftList)}
                  onChange={(event) => setSelection(event.target.value)}>
                  {additionalChanged && <option value={selected.listId}>{selected.code} · {selected.name}</option>}
                  {additional.map((list) => <option key={list.listId} value={list.listId}>{list.code} · {list.name}</option>)}
                </select>
              </Field>
              <DirectPriceForm {...shared} key={key + selected.listId} kind="price" listId={selected.listId}
                title={L("Weiterer Verkaufspreis", "Additional selling price")} netLabel={L("Weiterer Verkaufspreis netto", "Additional list price (net)")}
                slot={additionalChanged ? { unavailable: "listChanged" } : fixedSlot(data, "price", selected.listId, on)}
                onDraftChange={(state) => {
                  setAdditionalDraftList(state.dirty || state.saving ? selected : undefined);
                  updateDraft("additional", state);
                }} />
            </div>
          )}
          {!quick && <div className="grid gap-3 md:grid-cols-2">
            <DirectPriceForm {...shared} key={key + "retail"} kind="retail"
              title={L("UVP", "Recommended retail price")} netLabel={L("UVP netto", "Recommended retail price (net)")}
              slot={fixedSlot(data, "retail", null, on)} onDraftChange={(state) => updateDraft("retail", state)} />
            <DirectPriceForm {...shared} key={key + "floor"} kind="floor"
              title={L("Mindest-VK", "Minimum selling price")} netLabel={L("Mindest-VK netto", "Minimum selling price (net)")}
              slot={fixedSlot(data, "floor", null, on)} onDraftChange={(state) => updateDraft("floor", state)} />
          </div>}
        </>
      )}
    </section>
  );
}
