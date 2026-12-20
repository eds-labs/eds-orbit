"use client";

import Link from "next/link";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { z } from "zod";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  formatPrice,
  formatPriceQuantity,
  priceInputText,
} from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import {
  createArticleSupplierSource,
  createSourcePrice,
  initialSourcePrice,
  type priceOptions,
  type SourcePrice,
  type sourcePricePage,
  type SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import {
  emptyPriceConditions,
  priceConditionsDraft,
  priceDecimalPattern,
  serializePriceConditions,
  SupplierPriceConditionsEditor,
  type PriceConditionsDraft,
} from "@/components/erp/supplier-price-conditions";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";

export type PurchaseDraftState = { dirty: boolean; saving: boolean };
const label = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;

export function articlePurchaseError(error: unknown, locale: Locale) {
  const L = label(locale);
  if (error instanceof ApiError) {
    switch (error.code) {
      case "PARTNER_NAME_CONFLICT":
        return L(
          "Ein ähnlich benannter Geschäftspartner existiert bereits. Wähle den vorhandenen Partner oder bestätige einen neuen.",
          "A similarly named business partner exists. Select that partner or confirm that this is a new one.",
        );
      case "SUPPLIER_ALREADY_REGISTERED":
        return L(
          "Dieser Geschäftspartner ist bereits als Lieferant registriert.",
          "This business partner already has a supplier profile.",
        );
      case "SUPPLIER_ARTICLE_ALREADY_LINKED":
        return L(
          "Dieser Artikel ist dem Lieferanten bereits zugeordnet.",
          "This item is already assigned to the supplier.",
        );
      case "SOURCE_PREFERENCE_CONFLICT":
        return L(
          "Die bevorzugte Bezugsquelle hat sich geändert. Prüfe die Auswahl und versuche es erneut.",
          "The preferred source has changed. Check the selection and try again.",
        );
      case "SUPPLIER_SKU_INVALID":
        return L(
          "Die Lieferantenartikelnummer ist ungültig.",
          "The supplier item number is invalid.",
        );
      case "SUPPLIER_SKU_CONFLICT":
        return L(
          "Die Lieferantenartikelnummer ist bereits vergeben.",
          "This supplier item number is already in use.",
        );
      case "SUPPLIER_ARCHIVED":
      case "SUPPLIER_SOURCE_INACTIVE":
      case "PARTNER_BLOCKED":
        return L(
          "Dieser Lieferant oder seine Bezugsquelle ist nicht für diese Aktion verfügbar.",
          "This supplier or supplier source is unavailable for this action.",
        );
      case "VERSION_CONFLICT":
      case "PRICE_PUBLICATION_REQUEST_CONFLICT":
        return L(
          "Der gespeicherte Preisstand hat sich geändert. Prüfe den aktuellen Preis und beginne die Bearbeitung erneut.",
          "The saved price revision has changed. Check the current price and start editing again.",
        );
      case "INVENTORY_UNIT_INCOMPATIBLE":
        return L(
          "Die Einkaufseinheit ist für diesen Artikel nicht verfügbar.",
          "The purchasing unit is unavailable for this item.",
        );
    }
    if ([401, 403, 404].includes(error.status)) {
      return L(
        "Diese Aktion ist für dieses Projekt oder deine Rolle nicht verfügbar.",
        "This action is unavailable for this project or role.",
      );
    }
  }
  return L(
    "Die Anfrage konnte nicht verarbeitet werden.",
    "The request could not be completed.",
  );
}

type PriceFieldsDraft = {
  net: string;
  currency: string;
  unitCode: string;
  validFrom: string;
  validUntil: string;
  reason: string;
  conditions: PriceConditionsDraft;
};

function priceInput(draft: PriceFieldsDraft, locale: Locale) {
  const conditions = serializePriceConditions(draft.conditions, locale);
  return {
    ...conditions,
    fields: {
      net: draft.net.trim().replace(",", "."),
      currency: draft.currency,
      unitCode: draft.unitCode,
      validFrom: draft.validFrom,
      ...(draft.validUntil && { validUntil: draft.validUntil }),
      ...(conditions.conditions && { conditions: conditions.conditions }),
      reason: draft.reason.trim(),
    },
  };
}

function PurchasePriceAmount({
  net,
  currency,
  unitCode,
  locale,
}: {
  net: string;
  currency: string;
  unitCode: string;
  locale: Locale;
}) {
  const amount = formatPrice(net, currency, locale);
  const exact = formatPrice(net, currency, locale, true);
  const unit = formatPriceUnit(unitCode, locale);
  const L = label(locale);
  return (
    <>
      {amount} / {unit}
      {exact !== amount && (
        <details>
          <summary>{L("Genauer Preis", "Exact price")}</summary>
          <span>{exact} / {unit}</span>
        </details>
      )}
    </>
  );
}

function PurchasePriceFields({
  draft,
  options,
  lockedUnit,
  disabled,
  locale,
  onChange,
}: {
  draft: PriceFieldsDraft;
  options: PriceOptions;
  lockedUnit?: boolean;
  disabled: boolean;
  locale: Locale;
  onChange: (draft: PriceFieldsDraft) => void;
}) {
  const L = label(locale);
  const [precise, setPrecise] = useState(false);
  const [editingPrice, setEditingPrice] = useState(false);
  const priceText = editingPrice
    ? draft.net
    : priceInputText(draft.net.replace(",", "."), locale, precise) || draft.net;
  const conditionError = serializePriceConditions(
    draft.conditions,
    locale,
  ).error;
  return (
    <fieldset className="work-stack" disabled={disabled}>
      <legend>{L("Einkaufspreis", "Purchase price")}</legend>
      <div className="work-actions">
        <Button type="button" variant="outline" size="sm" aria-pressed={precise} onClick={() => setPrecise(!precise)}>
          {L("Mehr Nachkommastellen", "More decimal places")}
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="field-label">{L("Nettopreis", "Net price")}</span>
          <Input
            required
            value={priceText}
            onBlur={() => setEditingPrice(false)}
            inputMode="decimal"
            maxLength={19}
            pattern={priceDecimalPattern}
            onChange={(event) => {
              setEditingPrice(true);
              onChange({ ...draft, net: event.target.value });
            }}
          />
        </label>
        <label className="grid gap-1">
          <span className="field-label">{L("Währung", "Currency")}</span>
          <select
            className="input"
            required
            disabled={lockedUnit}
            value={draft.currency}
            onChange={(event) =>
              onChange({ ...draft, currency: event.target.value })
            }
          >
            <option value="">
              {L("Währung auswählen", "Select currency")}
            </option>
            {options.currencies.map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="field-label">
            {L("Einkaufseinheit", "Purchasing unit")}
          </span>
          <select
            className="input"
            required
            disabled={lockedUnit}
            value={draft.unitCode}
            onChange={(event) =>
              onChange({ ...draft, unitCode: event.target.value })
            }
          >
            <option value="">{L("Einheit auswählen", "Select unit")}</option>
            {options.units.map(({ unitCode }) => (
              <option key={unitCode} value={unitCode}>
                {formatPriceUnit(unitCode, locale)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="field-label">
            {L("Mindestbestellmenge", "Minimum order quantity")}
          </span>
          <Input
            value={draft.conditions.minOrderQuantity}
            inputMode="decimal"
            maxLength={19}
            pattern={priceDecimalPattern}
            onChange={(event) =>
              onChange({
                ...draft,
                conditions: {
                  ...draft.conditions,
                  minOrderQuantity: event.target.value,
                },
              })
            }
          />
        </label>
      </div>
      <label className="grid gap-1">
        <span className="field-label">
          {L("Änderungsgrund", "Reason for change")}
        </span>
        <Input
          required
          value={draft.reason}
          maxLength={300}
          onChange={(event) =>
            onChange({ ...draft, reason: event.target.value })
          }
        />
      </label>
      <details>
        <summary>
          {L("Gültigkeit und Staffelpreise", "Validity and tier prices")}
        </summary>
        <div className="work-stack">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="field-label">
                {L("Gültig ab", "Valid from")}
              </span>
              <Input
                required
                type="date"
                value={draft.validFrom}
                onChange={(event) =>
                  onChange({ ...draft, validFrom: event.target.value })
                }
              />
            </label>
            <label className="grid gap-1">
              <span className="field-label">
                {L("Gültig bis", "Valid until")}
              </span>
              <Input
                type="date"
                min={draft.validFrom}
                value={draft.validUntil}
                onChange={(event) =>
                  onChange({ ...draft, validUntil: event.target.value })
                }
              />
            </label>
          </div>
          <SupplierPriceConditionsEditor
            value={draft.conditions}
            hideMinimum
            disabled={disabled}
            locale={locale}
            onChange={(conditions) => onChange({ ...draft, conditions })}
          />
        </div>
      </details>
      {conditionError && <p role="status">{conditionError}</p>}
    </fieldset>
  );
}

function purchaseDefaults(
  options: PriceOptions,
  today: string,
  preferredUnit?: string,
): PriceFieldsDraft {
  return {
    net: "",
    currency:
      options.defaultPurchaseCurrency ??
      (options.currencies.length === 1 ? options.currencies[0]! : ""),
    unitCode:
      (
        options.units.find((unit) => unit.unitCode === preferredUnit) ??
        options.units.find((unit) => unit.unitCode === unit.baseUnitCode) ??
        options.units[0]
      )?.unitCode ?? "",
    validFrom: today,
    validUntil: "",
    reason: "",
    conditions: emptyPriceConditions,
  };
}

export function ArticleSupplierSourceForm({
  base,
  articleId,
  supplier,
  locale,
  canWrite,
  canPublishPrice,
  preferredSourceId,
  onClose,
  onBack,
  onCreated,
  onExistingSource,
  onDraftStateChange,
}: {
  base: string;
  articleId: string;
  supplier: { id: string; name: string };
  locale: Locale;
  canWrite: boolean;
  canPublishPrice: boolean;
  preferredSourceId: string | null;
  onClose: () => void;
  onBack?: () => void;
  onCreated: (record: SupplierSource) => void;
  onExistingSource: () => void;
  onDraftStateChange: (state: PurchaseDraftState) => void;
}) {
  const L = label(locale);
  const skuInput = useRef<HTMLInputElement>(null);
  useEffect(() => skuInput.current?.focus(), []);
  const [supplierSku, setSku] = useState("");
  const [preferred, setPreferred] = useState(false);
  const [withPrice, setWithPrice] = useState(canPublishPrice);
  const [priceDraft, setPriceDraft] = useState<PriceFieldsDraft | null>(null);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const posting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [conflict, setConflict] = useState(false);
  const path = `${base}/suppliers/${encodeURIComponent(supplier.id)}`;
  const options = useInventoryQuery<PriceOptions>(
    canPublishPrice && withPrice
      ? `${path}/articles/${encodeURIComponent(articleId)}/price-options`
      : null,
  );
  const draft =
    priceDraft ?? (options.fresh && purchaseDefaults(options.fresh, today));
  const price = draft && priceInput(draft, locale);
  const validPrice =
    price &&
    !price.error &&
    initialSourcePrice.safeParse({
      ...price.fields,
      requestId: "00000000-0000-4000-8000-000000000000",
    }).success;
  const savePrice = canPublishPrice && withPrice;
  const dirty = Boolean(supplierSku || preferred || priceDraft);

  useEffect(() => {
    onDraftStateChange({ dirty, saving: pending });
  }, [dirty, pending, onDraftStateChange]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      posting.current ||
      !canWrite ||
      conflict ||
      (savePrice && (!validPrice || !price))
    )
      return;
    const source = {
      articleId,
      supplierSku: supplierSku.trim(),
      ...(preferred && {
        preferred: { expectedPreferredId: preferredSourceId },
      }),
    };
    const payload = JSON.stringify({
      ...source,
      price: savePrice ? price?.fields : undefined,
    });
    if (savePrice && retry.current?.payload !== payload)
      retry.current = { payload, key: crypto.randomUUID() };
    const parsed = createArticleSupplierSource.safeParse({
      ...source,
      ...(savePrice && {
        initialPrice: { ...price?.fields, requestId: retry.current?.key },
      }),
    });
    if (!parsed.success) return;

    posting.current = true;
    setPending(true);
    setError(null);
    try {
      onCreated(await post<SupplierSource>(`${path}/sources`, parsed.data));
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        [
          "SUPPLIER_ARTICLE_ALREADY_LINKED",
          "SOURCE_PREFERENCE_CONFLICT",
        ].includes(reason.code)
      ) {
        onExistingSource();
        if (reason.code === "SUPPLIER_ARTICLE_ALREADY_LINKED")
          setConflict(true);
        if (reason.code === "SOURCE_PREFERENCE_CONFLICT") setPreferred(false);
      }
      setError(reason);
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  return (
    <form className="work-stack" onSubmit={submit}>
      <label className="grid gap-1">
        <span className="field-label">
          {L("Lieferantenartikelnummer", "Supplier item number")}
        </span>
        <Input
          ref={skuInput}
          value={supplierSku}
          required
          maxLength={160}
          disabled={pending || !canWrite}
          onChange={(event) => setSku(event.target.value)}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={preferred}
          disabled={pending || !canWrite}
          onChange={(event) => setPreferred(event.target.checked)}
        />{" "}
        {L("Als bevorzugte Bezugsquelle festlegen", "Set as preferred source")}
      </label>
      {preferred && preferredSourceId && (
        <p>
          {L(
            "Die bisher bevorzugte Bezugsquelle wird ersetzt.",
            "The current preferred source will be replaced.",
          )}
        </p>
      )}
      {canPublishPrice && (
        <label>
          <input
            type="checkbox"
            checked={withPrice}
            disabled={pending}
            onChange={(event) => setWithPrice(event.target.checked)}
          />{" "}
          {L("Einkaufspreis erfassen", "Enter purchase price")}
        </label>
      )}
      {savePrice && options.loading && (
        <Loading
          label={L(
            "Einkaufseinheiten werden geladen …",
            "Loading purchasing units…",
          )}
        />
      )}
      {savePrice && options.error && (
        <InventoryRequestError
          error={options.error}
          locale={locale}
          retry={options.refresh}
        />
      )}
      {savePrice && options.fresh && draft && (
        <PurchasePriceFields
          draft={draft}
          options={options.fresh}
          disabled={pending || !canWrite}
          locale={locale}
          onChange={setPriceDraft}
        />
      )}
      {Boolean(error) && (
        <Alert kind="error">{articlePurchaseError(error, locale)}</Alert>
      )}
      <div className="work-actions">
        <Button
          type="submit"
          disabled={
            pending ||
            !canWrite ||
            conflict ||
            !supplierSku.trim() ||
            (savePrice && (!options.fresh || !validPrice))
          }
        >
          {savePrice
            ? L(
                "Zuordnung und EK speichern",
                "Save assignment and purchase price",
              )
            : L("Bezugsquelle hinzufügen", "Add supplier source")}
        </Button>
        {onBack && !dirty && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={onBack}
          >
            {L("Lieferant wechseln", "Change supplier")}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          {L("Abbrechen", "Cancel")}
        </Button>
      </div>
    </form>
  );
}

type History = z.output<typeof sourcePricePage>;
type PriceOptions = z.output<typeof priceOptions>;
type Price = History["items"][number];
const historyPageSize = 10;

type PriceDraft = PriceFieldsDraft & {
  version: number;
  previous: Price | null;
};

export function ArticleSupplierPrices({
  path,
  source,
  supplierName,
  supplierHref,
  locale,
  canWrite,
  editing,
  openingPriceId,
  allowOpen,
  onEdit,
  onClose,
  onPublished,
  onDraftStateChange,
}: {
  path: string;
  source: SupplierSource;
  supplierName: string;
  supplierHref: string;
  locale: Locale;
  canWrite: boolean;
  editing: boolean;
  openingPriceId?: string;
  allowOpen: boolean;
  onEdit: (priceId?: string) => void;
  onClose: () => void;
  onPublished: () => void;
  onDraftStateChange: (state: PurchaseDraftState) => void;
}) {
  const L = label(locale);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<PriceDraft | null>(null);
  const posting = useRef(false);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<SourcePrice | null>(null);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const prices = useInventoryQuery<History>(
    `${path}/prices?${new URLSearchParams({
      page: String(page),
      pageSize: String(historyPageSize),
      asOf: today,
      status: "current",
    })}`,
  );
  const lastVersion = useRef(source.version);
  const refreshPrices = useEffectEvent(() => prices.refresh());
  useEffect(() => {
    if (lastVersion.current !== source.version) {
      lastVersion.current = source.version;
      refreshPrices();
    }
  }, [source.version]);
  const options = useInventoryQuery<PriceOptions>(
    canWrite && editing ? `${path}/price-options` : null,
  );
  const dirty = draft !== null;

  useEffect(() => {
    if (editing) onDraftStateChange({ dirty, saving: pending });
  }, [dirty, pending, editing, onDraftStateChange]);

  function start(previous: Price | null) {
    if (!canWrite || !prices.fresh || !options.fresh) return;
    setDraft({
      ...purchaseDefaults(options.fresh, today, source.packagingUnit?.unitCode),
      version: prices.fresh.sourceVersion,
      previous,
      ...(previous && {
        net: priceInputText(previous.net, locale, true),
        currency: previous.currency,
        unitCode: previous.unitCode,
        validUntil: previous.validUntil ?? "",
        conditions: priceConditionsDraft(previous.conditions, locale),
      }),
    });
    setError(null);
    setSaved(null);
  }

  const openingPriceHandled = useRef<string | null>(null);
  const startPrice = useEffectEvent(start);
  useEffect(() => {
    if (!editing) {
      openingPriceHandled.current = null;
      return;
    }
    if (
      !openingPriceId ||
      openingPriceHandled.current === openingPriceId ||
      !prices.fresh ||
      !options.fresh
    )
      return;
    openingPriceHandled.current = openingPriceId;
    const selected = prices.fresh.items.find(
      (item) => item.id === openingPriceId && !item.priceList,
    );
    if (
      selected &&
      options.fresh.units.some((unit) => unit.unitCode === selected.unitCode)
    ) {
      startPrice(selected);
    }
  }, [editing, openingPriceId, prices.fresh, options.fresh]);

  const canEdit =
    canWrite && Boolean(prices.fresh && options.fresh?.units.length);
  const price = draft && priceInput(draft, locale);
  const validation =
    draft &&
    price &&
    !price.error &&
    draft.reason.trim() &&
    createSourcePrice.safeParse({ ...price.fields, version: draft.version });

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (
      !validation ||
      !validation.success ||
      !canWrite ||
      posting.current ||
      conflict
    )
      return;
    const payload = JSON.stringify(validation.data);
    if (retry.current?.payload !== payload)
      retry.current = { payload, key: crypto.randomUUID() };
    posting.current = true;
    setPending(true);
    setError(null);
    try {
      const revision = await post<SourcePrice>(`${path}/prices`, {
        ...validation.data,
        requestId: retry.current.key,
      });
      setSaved(revision);
      setDraft(null);
      setPage(1);
      prices.refresh();
      onPublished();
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        ["VERSION_CONFLICT", "PRICE_PUBLICATION_REQUEST_CONFLICT"].includes(
          reason.code,
        )
      ) {
        setConflict(true);
        prices.refresh();
      }
      setError(reason);
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  function resetDraft() {
    setDraft(null);
    setError(null);
    setConflict(false);
    retry.current = null;
  }

  const current = prices.data;
  if (!editing) {
    return (
      <div className="work-stack">
        {prices.error ? (
          <InventoryRequestError
            error={prices.error}
            locale={locale}
            retry={prices.refresh}
          />
        ) : !current ? (
          <Loading
            label={L(
              "Einkaufspreise werden geladen …",
              "Loading purchase prices…",
            )}
          />
        ) : current.items.length ? (
          <ul
            aria-label={L("Aktuelle Einkaufspreise", "Current purchase prices")}
          >
            {current.items.map((item) => (
              <li key={item.id}>
                {L("EK netto", "Net purchase price")} ·{" "}
                <PurchasePriceAmount {...item} locale={locale} />
                {item.conditions?.minOrderQuantity && (
                  <>
                    {" "}
                    · {L("Mindestbestellmenge", "Minimum order quantity")}{" "}
                    {formatPriceQuantity(
                      item.conditions.minOrderQuantity,
                      locale,
                    )}
                  </>
                )}
                {item.priceList && <> · {item.priceList.name}</>}
                {canWrite && !item.priceList && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!allowOpen}
                    onClick={() => onEdit(item.id)}
                    aria-label={`${L("EK netto bearbeiten", "Edit net purchase price")} · ${supplierName} · ${item.currency} / ${formatPriceUnit(item.unitCode, locale)}`}
                  >
                    {L("Bearbeiten", "Edit")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>{L("Kein gültiger Einkaufspreis", "No current purchase price")}</p>
        )}
        {(canWrite || (current?.total ?? 0) > historyPageSize) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!allowOpen}
            onClick={() => onEdit()}
          >
            {canWrite
              ? L("EK-Preise bearbeiten", "Edit purchase prices")
              : L("Alle EK-Preise anzeigen", "View all purchase prices")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <section
      className="work-stack"
      aria-label={L("Einkaufspreis bearbeiten", "Purchase price editor")}
    >
      <div className="work-actions">
        <strong>
          {L("Einkaufspreise", "Purchase prices")} · {supplierName}
        </strong>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={dirty || pending}
          onClick={onClose}
        >
          {L("Bearbeitung schließen", "Close editor")}
        </Button>
      </div>
      {saved && (
        <Alert kind="success">
          {L("EK-Preis veröffentlicht.", "Purchase price published.")}
        </Alert>
      )}
      {prices.error ? (
        <InventoryRequestError
          error={prices.error}
          locale={locale}
          retry={prices.refresh}
        />
      ) : (
        !current && (
          <Loading
            label={L(
              "Einkaufspreise werden geladen …",
              "Loading purchase prices…",
            )}
          />
        )
      )}
      {options.error && (
        <InventoryRequestError
          error={options.error}
          locale={locale}
          retry={options.refresh}
        />
      )}
      {canWrite && options.loading && (
        <Loading
          label={L(
            "Einkaufseinheiten werden geladen …",
            "Loading purchasing units…",
          )}
        />
      )}
      {canWrite && options.fresh?.units.length === 0 && (
        <Alert kind="warning">
          {L(
            "Für diesen Artikel ist keine Einkaufseinheit verfügbar.",
            "No purchasing unit is available for this item.",
          )}
        </Alert>
      )}
      {draft ? (
        <form className="work-stack" onSubmit={publish}>
          {options.data && (
            <PurchasePriceFields
              draft={draft}
              options={options.data}
              lockedUnit={Boolean(draft.previous)}
              disabled={pending}
              locale={locale}
              onChange={(value) => setDraft({ ...draft, ...value })}
            />
          )}
          {Boolean(error) && (
            <Alert kind="error">{articlePurchaseError(error, locale)}</Alert>
          )}
          <div className="work-actions">
            <Button
              type="submit"
              disabled={
                pending ||
                !canWrite ||
                conflict ||
                !validation ||
                !validation.success ||
                !options.data?.units.some(
                  ({ unitCode }) => unitCode === draft.unitCode,
                )
              }
            >
              {L("EK-Preis veröffentlichen", "Publish purchase price")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={resetDraft}
            >
              {conflict
                ? L("Aktuelle Preise prüfen", "Review current prices")
                : L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        current && (
          <>
            {current.items.length === 0 && (
              <Empty
                title={L(
                  "Keine aktuell gültigen Einkaufspreise",
                  "No current purchase prices",
                )}
              />
            )}
            {current.items.map((price) => (
              <div className="work-actions" key={price.id}>
                <div>
                  <PurchasePriceAmount {...price} locale={locale} />
                </div>
                {price.priceList && (
                  <span>
                    {price.priceList.name} · {L("Revision", "Revision")}{" "}
                    {price.priceList.revision}
                  </span>
                )}
                {canEdit &&
                  !price.priceList &&
                  options.fresh?.units.some(
                    ({ unitCode }) => unitCode === price.unitCode,
                  ) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => start(price)}
                    >
                      {L("Bearbeiten", "Edit")}
                    </Button>
                  )}
              </div>
            ))}
            {(page > 1 || current.total > historyPageSize) && (
              <div className="work-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {L("Zurück", "Previous")}
                </Button>
                <span>
                  {page} / {Math.ceil(current.total / historyPageSize)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page * historyPageSize >= current.total}
                  onClick={() => setPage(page + 1)}
                >
                  {L("Weiter", "Next")}
                </Button>
              </div>
            )}
            {canEdit && (
              <div className="work-actions">
                <Button type="button" onClick={() => start(null)}>
                  {current.total
                    ? L("Neuer EK-Preis", "New purchase price")
                    : L("Neuen EK-Preis eingeben", "Enter purchase price")}
                </Button>
              </div>
            )}
          </>
        )
      )}
      <details>
        <summary>
          {L("Preislisten und Verlauf", "Price lists and history")}
        </summary>
        <Link href={supplierHref}>
          {L("Preise im Einkauf öffnen", "Open prices in Purchasing")}
        </Link>
      </details>
    </section>
  );
}
