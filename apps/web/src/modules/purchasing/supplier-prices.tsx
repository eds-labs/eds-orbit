"use client";

import { useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  priceOptions,
  SourcePrice,
  SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import {
  label,
  purchasingError,
  useScopedResource,
  type Page,
} from "./requests";
import { PurchaseOrderDraftPanel } from "./purchase-order-draft";
import {
  emptyPriceConditions,
  priceDecimalPattern,
  serializePriceConditions,
  SupplierPriceConditions,
  SupplierPriceConditionsEditor,
} from "@/components/erp/supplier-price-conditions";
import priceStyles from "@/components/erp/supplier-price-conditions.module.css";
import styles from "./supplier-workspace.module.css";

const decimal = (value: string) => value.trim().replace(",", ".");
type RevisionStatus = "current" | "historical" | "future";
type HistoryRow = SourcePrice & {
  status?: RevisionStatus;
  priceList?: { id: string; code: string; name: string; revision: number };
  actorId?: string;
  reason?: string;
};
const revisionLabels = {
  current: ["Gültig", "Current"],
  historical: ["Historisch", "Historical"],
  future: ["Zukünftig", "Future"],
} as const;

export function SupplierPricesDialog({
  path,
  source,
  supplierActive,
  canPublish,
  locale,
  onClose,
}: {
  path: string;
  source: SupplierSource;
  supplierActive: boolean;
  canPublish: boolean;
  locale: Locale;
  onClose: () => void;
}) {
  const L = label(locale);
  const statusText = (status: RevisionStatus) =>
    revisionLabels[status][locale === "de" ? 0 : 1];
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({
    currency: "",
    unitCode: "",
    status: "",
    asOf: new Date().toISOString().slice(0, 10),
  });
  const [historyFilter, setHistoryFilter] = useState(filters);
  const [expectedVersion, setExpectedVersion] = useState(source.version);
  const [changeReason, setChangeReason] = useState("");
  const [conflict, setConflict] = useState(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [unitOverride, setUnit] = useState<string | null>(null);
  const [currency, setCurrency] = useState("");
  const [net, setNet] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [conditions, setConditions] = useState(emptyPriceConditions);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [draftPending, setDraftPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const writeAvailable = canPublish && source.active && supplierActive;
  const history = useScopedResource<
    Page<HistoryRow> & { sourceVersion: number }
  >(
    `${path}/prices?${new URLSearchParams({
      page: String(page),
      asOf: historyFilter.asOf,
      ...(historyFilter.currency && { currency: historyFilter.currency }),
      ...(historyFilter.unitCode && { unitCode: historyFilter.unitCode }),
      ...(historyFilter.status && { status: historyFilter.status }),
    })}`,
  );
  const options = useScopedResource<z.output<typeof priceOptions>>(
    writeAvailable ? `${path}/price-options` : null,
  );
  const preferredPackage = options.data?.units.find(
    (unit) => unit.unitCode === source.packagingUnit?.unitCode,
  );
  const unitCode = unitOverride ?? preferredPackage?.unitCode ?? "";
  const selectedUnit = options.data?.units.find(
    (unit) => unit.unitCode === unitCode,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      pending ||
      conflict ||
      !selectedUnit ||
      !currency ||
      !validFrom ||
      !changeReason.trim()
    )
      return;
    setError(null);
    setSaved(false);
    const parsedConditions = serializePriceConditions(conditions, locale);
    if (parsedConditions.error) {
      setError(parsedConditions.error);
      return;
    }
    const data = {
      version: expectedVersion,
      unitCode,
      currency,
      net: decimal(net),
      validFrom,
      reason: changeReason.trim(),
      ...(validUntil && { validUntil }),
      ...(parsedConditions.conditions && {
        conditions: parsedConditions.conditions,
      }),
    };
    const payload = JSON.stringify(data);
    if (retry.current?.payload !== payload)
      retry.current = { payload, key: crypto.randomUUID() };
    setPending(true);
    try {
      const revision = await post<SourcePrice>(`${path}/prices`, {
        ...data,
        requestId: retry.current.key,
      });
      setExpectedVersion(revision.sourceVersion);
      setChangeReason("");
      setNet("");
      setValidUntil("");
      setConditions(emptyPriceConditions);
      setSaved(true);
      setPage(1);
      history.refresh();
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        ["VERSION_CONFLICT", "PRICE_PUBLICATION_REQUEST_CONFLICT"].includes(
          reason.code,
        )
      ) {
        setConflict(true);
        history.refresh();
      }
      setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Einkaufspreise", "Purchase prices")}
      description={`${source.article.name} · ${source.supplierSku}`}
      onClose={() => {
        if (!pending && !draftPending) onClose();
      }}
    >
      <div className={styles.stack}>
        {writeAvailable && options.error && (
          <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
        )}
        {writeAvailable && !options.error && options.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {writeAvailable && options.data && (
          <form
            className={styles.stack}
            onChange={() => saved && setSaved(false)}
            onSubmit={submit}
          >
            <fieldset
              className={`${styles.formGrid} ${priceStyles.conditionGroup}`}
              disabled={pending}
            >
              <label className={styles.field}>
                <span className="field-label">
                  {L("Nettopreis", "Net price")}
                </span>
                <Input
                  required
                  type="text"
                  inputMode="decimal"
                  maxLength={19}
                  value={net}
                  pattern={priceDecimalPattern}
                  onChange={(event) => setNet(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">{L("Währung", "Currency")}</span>
                <select
                  className="input"
                  required
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                >
                  <option value="">
                    {L("Währung auswählen", "Select currency")}
                  </option>
                  {options.data.currencies.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Einkaufseinheit", "Purchasing unit")}
                </span>
                <select
                  className="input"
                  required
                  value={unitCode}
                  onChange={(event) => setUnit(event.target.value)}
                >
                  <option value="">
                    {L("Einheit auswählen", "Select unit")}
                  </option>
                  {options.data.units.map((unit) => (
                    <option key={unit.unitCode} value={unit.unitCode}>
                      {unit.unitCode}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Gültig ab", "Effective from")}
                </span>
                <Input
                  type="date"
                  required
                  value={validFrom}
                  onChange={(event) => setValidFrom(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Gültig bis einschließlich", "Effective through")}
                </span>
                <Input
                  type="date"
                  min={validFrom || undefined}
                  value={validUntil}
                  onChange={(event) => setValidUntil(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Änderungsgrund", "Revision reason")}
                </span>
                <Input
                  required
                  maxLength={300}
                  value={changeReason}
                  onChange={(event) => setChangeReason(event.target.value)}
                />
              </label>
            </fieldset>
            {selectedUnit && (
              <p>
                {L("Umrechnung", "Conversion")} · 1 {selectedUnit.unitCode} ={" "}
                {selectedUnit.numerator}/{selectedUnit.denominator}{" "}
                {selectedUnit.baseUnitCode}
              </p>
            )}
            <SupplierPriceConditionsEditor
              value={conditions}
              onChange={setConditions}
              disabled={pending}
              locale={locale}
            />
            {error && <Alert kind="error">{error}</Alert>}
            {conflict && (
              <div className={styles.actions}>
                <p>
                  {L(
                    "Prüfe die aktualisierte Preishistorie vor dem erneuten Speichern.",
                    "Review the updated price history before saving again.",
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!history.data || history.loading}
                  onClick={() => {
                    if (!history.data) return;
                    setExpectedVersion(history.data.sourceVersion);
                    setConflict(false);
                    setError(null);
                  }}
                >
                  {L("Aktuelle Version übernehmen", "Use current version")}
                </Button>
              </div>
            )}
            {saved && (
              <Alert kind="success">
                {L("Preisrevision gespeichert.", "Price revision saved.")}
              </Alert>
            )}
            <div className={styles.actions}>
              <Button
                type="submit"
                disabled={
                  pending ||
                  conflict ||
                  !changeReason.trim() ||
                  !selectedUnit ||
                  !currency ||
                  !net ||
                  !validFrom
                }
              >
                {L("Preisrevision anlegen", "Append price revision")}
              </Button>
            </div>
          </form>
        )}
        <form
          className={styles.stack}
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setHistoryFilter({
              ...filters,
              currency: filters.currency.trim().toUpperCase(),
              unitCode: filters.unitCode.trim().toLowerCase(),
            });
          }}
        >
          <fieldset
            className={`${styles.formGrid} ${priceStyles.conditionGroup}`}
          >
            <legend>
              {L("Preisrevisionen filtern", "Filter price revisions")}
            </legend>
            <label className={styles.field}>
              <span className="field-label">
                {L("Revisionswährung", "Revision currency")}
              </span>
              <Input
                value={filters.currency}
                pattern="[A-Za-z]{3,4}"
                autoCapitalize="characters"
                maxLength={4}
                onChange={(event) =>
                  setFilters({ ...filters, currency: event.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              <span className="field-label">
                {L("Revisionseinheit", "Revision unit")}
              </span>
              <Input
                value={filters.unitCode}
                maxLength={32}
                pattern="[A-Za-z][A-Za-z0-9\-]{0,31}"
                onChange={(event) =>
                  setFilters({ ...filters, unitCode: event.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              <span className="field-label">
                {L("Revisionsdatum", "Revision date")}
              </span>
              <Input
                type="date"
                required
                value={filters.asOf}
                onChange={(event) =>
                  setFilters({ ...filters, asOf: event.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              <span className="field-label">
                {L("Revisionsstatus", "Revision status")}
              </span>
              <select
                className="input"
                value={filters.status}
                onChange={(event) =>
                  setFilters({ ...filters, status: event.target.value })
                }
              >
                <option value="">{L("Alle", "All")}</option>
                {(Object.keys(revisionLabels) as RevisionStatus[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {statusText(key)}
                    </option>
                  ),
                )}
              </select>
            </label>
          </fieldset>
          <div className={styles.actions}>
            <Button type="submit" variant="outline">
              {L("Revisionen filtern", "Filter revisions")}
            </Button>
          </div>
        </form>
        {history.error && (
          <Alert kind="error">{purchasingError(history.error, locale)}</Alert>
        )}
        {history.loading && <Loading label={L("Lädt …", "Loading…")} />}
        {history.data?.items.length === 0 && (
          <p>
            {L("Keine Preisrevisionen vorhanden.", "No price revisions yet.")}
          </p>
        )}
        {!!history.data?.items.length && (
          <ul
            className={styles.sourceList}
            aria-label={L("Preisrevisionen", "Price revisions")}
          >
            {history.data.items.map((row) => (
              <li className={styles.sourceRow} key={row.id}>
                <span>
                  {row.net} {row.currency} / {row.unitCode}
                </span>
                <span>
                  {L("Gültig ab", "Effective from")} {row.validFrom} ·{" "}
                  {row.validUntil &&
                    `${L("Bis einschließlich", "Through")} ${row.validUntil} · `}
                  {L("Version", "Version")} {row.sourceVersion}
                </span>
                {row.status && <span>{statusText(row.status)}</span>}
                {row.priceList && (
                  <span>
                    {row.priceList.name} · {row.priceList.code} ·{" "}
                    {L("Fassung", "Edition")} {row.priceList.revision}
                  </span>
                )}
                {row.reason && (
                  <span>
                    {L("Änderungsgrund", "Revision reason")} · {row.reason}
                  </span>
                )}
                {row.actorId && (
                  <span>
                    {L("Erfasst von", "Recorded by")} · {row.actorId}
                  </span>
                )}
                {row.conditions && (
                  <details className={priceStyles.historyConditions}>
                    <summary>
                      {L("Preiskonditionen", "Price conditions")}
                    </summary>
                    <SupplierPriceConditions price={row} locale={locale} />
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {(page > 1 ||
          (history.data?.total ?? 0) > (history.data?.pageSize ?? 30)) && (
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {L("Zurück", "Previous")}
            </Button>
            <span>{page}</span>
            <Button
              type="button"
              variant="outline"
              disabled={
                !history.data ||
                history.data.total <= page * history.data.pageSize
              }
              onClick={() => setPage(page + 1)}
            >
              {L("Weiter", "Next")}
            </Button>
          </div>
        )}
        {canPublish && (
          <PurchaseOrderDraftPanel
            source={source}
            path={path}
            sourceVersion={history.data?.sourceVersion ?? null}
            options={options.data}
            refreshSource={history.refresh}
            refreshOptions={options.refresh}
            onPending={setDraftPending}
          />
        )}
      </div>
    </Modal>
  );
}
