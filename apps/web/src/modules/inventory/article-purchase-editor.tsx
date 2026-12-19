"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  createSource,
  createSourcePrice,
  type priceOptions,
  type SourcePrice,
  type sourcePricePage,
  type SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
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

export function ArticleSupplierSourceDialog({
  base,
  articleId,
  supplier,
  locale,
  canWrite,
  onClose,
  onCreated,
  onExistingSource,
  onDraftStateChange,
}: {
  base: string;
  articleId: string;
  supplier: { id: string; name: string };
  locale: Locale;
  canWrite: boolean;
  onClose: () => void;
  onCreated: (record: SupplierSource) => void;
  onExistingSource: () => void;
  onDraftStateChange: (state: PurchaseDraftState) => void;
}) {
  const L = label(locale);
  const [supplierSku, setSku] = useState("");
  const posting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    onDraftStateChange({ dirty: true, saving: pending });
  }, [pending, onDraftStateChange]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const data = createSource.safeParse({
      articleId,
      supplierSku: supplierSku.trim(),
    });
    if (!data.success || posting.current || !canWrite) return;
    posting.current = true;
    setPending(true);
    setError(null);
    try {
      onCreated(
        await post<SupplierSource>(
          `${base}/suppliers/${encodeURIComponent(supplier.id)}/sources`,
          data.data,
        ),
      );
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        reason.code === "SUPPLIER_ARTICLE_ALREADY_LINKED"
      )
        onExistingSource();
      setError(reason);
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Bezugsquelle hinzufügen", "Add supplier source")}
      description={supplier.name}
      onClose={() => !posting.current && onClose()}
    >
      <form className="work-stack" onSubmit={submit}>
        <label className="grid gap-1">
          <span className="field-label">
            {L("Lieferantenartikelnummer", "Supplier item number")}
          </span>
          <Input
            value={supplierSku}
            required
            maxLength={160}
            disabled={pending || !canWrite}
            onChange={(event) => setSku(event.target.value)}
          />
        </label>
        {Boolean(error) && (
          <Alert kind="error">{articlePurchaseError(error, locale)}</Alert>
        )}
        <div className="work-actions">
          <Button
            type="submit"
            disabled={pending || !canWrite || !supplierSku.trim()}
          >
            {L("Bezugsquelle hinzufügen", "Add supplier source")}
          </Button>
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
    </Modal>
  );
}

type History = z.output<typeof sourcePricePage>;
type PriceOptions = z.output<typeof priceOptions>;
type Price = History["items"][number];
const historyPageSize = 10;

type PriceDraft = {
  version: number;
  previous: Price | null;
  net: string;
  currency: string;
  unitCode: string;
  validFrom: string;
  validUntil: string;
  reason: string;
};

export function ArticlePurchasePriceDialog({
  path,
  source,
  supplierName,
  supplierHref,
  locale,
  canWrite,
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
  const options = useInventoryQuery<PriceOptions>(
    canWrite ? `${path}/price-options` : null,
  );
  const dirty = draft !== null;

  useEffect(() => {
    onDraftStateChange({ dirty, saving: pending });
  }, [dirty, pending, onDraftStateChange]);

  function start(previous: Price | null) {
    if (!canWrite || !prices.fresh || !options.fresh) return;
    const { currencies, units, defaultPurchaseCurrency } = options.fresh;
    const preferredUnit = source.packagingUnit?.unitCode;
    const defaultUnit =
      units.find((unit) => unit.unitCode === preferredUnit) ??
      units.find((unit) => unit.unitCode === unit.baseUnitCode) ??
      units[0];
    setDraft({
      version: prices.fresh.sourceVersion,
      previous,
      net: previous ? displayNet(previous.net, locale) : "",
      currency:
        previous?.currency ??
        defaultPurchaseCurrency ??
        (currencies.length === 1 ? currencies[0] : ""),
      unitCode: previous?.unitCode ?? defaultUnit?.unitCode ?? "",
      validFrom: today,
      validUntil: previous?.validUntil ?? "",
      reason: "",
    });
    setError(null);
    setSaved(null);
  }

  function update(
    field: keyof Omit<PriceDraft, "version" | "previous">,
    value: string,
  ) {
    setDraft((current) => current && { ...current, [field]: value });
  }

  const canEdit =
    canWrite && Boolean(prices.fresh && options.fresh?.units.length);
  const validation =
    draft &&
    createSourcePrice.safeParse({
      version: draft.version,
      currency: draft.currency,
      unitCode: draft.unitCode,
      net: draft.net.trim().replace(",", "."),
      validFrom: draft.validFrom,
      ...(draft.validUntil && { validUntil: draft.validUntil }),
      ...(draft.previous?.conditions && {
        conditions: draft.previous.conditions,
      }),
      reason: draft.reason.trim(),
    });

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!validation?.success || !canWrite || posting.current || conflict)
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

  const current = prices.fresh;
  return (
    <Modal
      title={L("Einkaufspreise", "Purchase prices")}
      description={`${supplierName} · ${source.supplierSku}`}
      onClose={() => !posting.current && onClose()}
    >
      <div className="work-stack">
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
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1">
                <span className="field-label">
                  {L("Nettopreis", "Net price")}
                </span>
                <Input
                  value={draft.net}
                  required
                  inputMode="decimal"
                  maxLength={19}
                  disabled={pending}
                  onChange={(event) => update("net", event.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className="field-label">{L("Währung", "Currency")}</span>
                <select
                  className="input"
                  value={draft.currency}
                  required
                  disabled={pending || Boolean(draft.previous)}
                  onChange={(event) => update("currency", event.target.value)}
                >
                  <option value="">
                    {L("Währung auswählen", "Select currency")}
                  </option>
                  {options.data?.currencies.map((currency) => (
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
                  value={draft.unitCode}
                  required
                  disabled={pending || Boolean(draft.previous)}
                  onChange={(event) => update("unitCode", event.target.value)}
                >
                  <option value="">
                    {L("Einheit auswählen", "Select unit")}
                  </option>
                  {options.data?.units.map(({ unitCode }) => (
                    <option key={unitCode}>{unitCode}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                <span className="field-label">
                  {L("Gültig ab", "Valid from")}
                </span>
                <Input
                  value={draft.validFrom}
                  required
                  type="date"
                  disabled={pending}
                  onChange={(event) => update("validFrom", event.target.value)}
                />
              </label>
            </div>
            <label className="grid gap-1">
              <span className="field-label">
                {L("Änderungsgrund", "Reason for change")}
              </span>
              <Input
                value={draft.reason}
                required
                maxLength={300}
                disabled={pending}
                onChange={(event) => update("reason", event.target.value)}
              />
            </label>
            <details>
              <summary>
                {L("Erweiterte Preisangaben", "Advanced price details")}
              </summary>
              <div className="work-stack">
                <label className="grid gap-1">
                  <span className="field-label">
                    {L("Gültig bis", "Valid until")}
                  </span>
                  <Input
                    value={draft.validUntil}
                    type="date"
                    min={draft.validFrom}
                    disabled={pending}
                    onChange={(event) =>
                      update("validUntil", event.target.value)
                    }
                  />
                </label>
                {draft.previous?.conditions && (
                  <p>
                    {L(
                      "Die bisherigen Preisstaffeln und Bestellbedingungen gelten auch für diese Revision.",
                      "The existing tiers and order conditions carry over to this revision.",
                    )}
                  </p>
                )}
              </div>
            </details>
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
                  !validation?.success ||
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
                  <strong>
                    {displayNet(price.net, locale)} {price.currency} /{" "}
                    {price.unitCode}
                  </strong>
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
            {L(
              "Staffeln, Preislisten und Verlauf",
              "Tiers, price lists and history",
            )}
          </summary>
          <Link href={supplierHref}>
            {L("Preise im Einkauf öffnen", "Open prices in Purchasing")}
          </Link>
        </details>
      </div>
    </Modal>
  );
}

function displayNet(net: string, locale: Locale) {
  return locale === "de" ? net.replace(".", ",") : net;
}
