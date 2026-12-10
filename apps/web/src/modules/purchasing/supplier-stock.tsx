"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, api, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useModuleAccess } from "@/platform/ui/module-access";
import type {
  PurchasePriceUnit,
  Supplier,
} from "../../../../../packages/schemas/src/purchasing";
import type {
  RecordSupplierStock,
  SupplierStockPage,
  SupplierStockPolicy,
  SupplierStockReceipt,
} from "../../../../../packages/schemas/src/supplier-stock";
import { label, purchasingError, useScopedResource } from "./requests";
import { SupplierFeeds } from "./supplier-feeds";
import {
  readImportRequestId,
  supplierImportRequestUncertain,
  writeImportRequestId,
} from "./supplier-import-requests";
import { supplierStockTable } from "../../../../../packages/studio/src/purchasing-supplier";
import { SupplierEmbeddedTable } from "./supplier-embedded-table";
import styles from "./supplier-workspace.module.css";

type SourceStock = SupplierStockPage["items"][number];
type RecordStatus = SupplierStockReceipt["rows"][number]["status"];

function stockError(reason: unknown, locale: Locale) {
  const L = label(locale);
  if (reason instanceof ApiError) {
    switch (reason.code) {
      case "SUPPLIER_STOCK_OBSERVATION_CONFLICT":
        return L(
          "Für diesen Zeitpunkt wurde bereits eine andere Bestandsmeldung gespeichert. Prüfe den Meldezeitpunkt.",
          "A different stock report already exists for this time. Check when the supplier reported the quantity.",
        );
      case "SUPPLIER_STOCK_OBSERVED_IN_FUTURE":
        return L(
          "Der Meldezeitpunkt darf nicht in der Zukunft liegen.",
          "The report time must be in the past.",
        );
      case "RETRY_CONFLICT":
        return L(
          "Diese Anfrage wurde mit anderen Angaben gespeichert. Prüfe die vorhandene Meldung.",
          "This request was saved with different details. Check the existing report.",
        );
    }
  }
  return purchasingError(reason, locale);
}

function dateTime(value: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function localDateTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
}

function reportAge(seconds: number, locale: Locale) {
  const L = label(locale);
  if (seconds < 60) return L("Gerade eben", "Just now");
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
  if (seconds < 3600)
    return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86400)
    return relative.format(-Math.floor(seconds / 3600), "hour");
  return relative.format(-Math.floor(seconds / 86400), "day");
}

function quantityLabel(quantity: string, locale: Locale) {
  const normalized = quantity.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return locale === "de" ? normalized.replace(".", ",") : normalized;
}

export function SupplierStock({
  base,
  supplier,
  canWrite,
  studioEnabled = false,
  feedRevision = 0,
}: {
  base: string;
  supplier: Supplier;
  canWrite: boolean;
  studioEnabled?: boolean;
  feedRevision?: number;
}) {
  const { identity, locale } = useWorkspace();
  const purchasing = useModuleAccess("purchasing");
  const L = label(locale);
  const supplierPath = `${base}/suppliers/${encodeURIComponent(supplier.id)}`;
  const path = `${supplierPath}/stock-observations`;
  const [page, setPage] = useState(1);
  const [source, setSource] = useState<SourceStock | null>(null);
  const [result, setResult] = useState<RecordStatus | null>(null);
  const reports = useScopedResource<SupplierStockPage>(`${path}?page=${page}`);
  const { data, refresh } = reports;
  const seenFeedRevision = useRef(feedRevision);

  useEffect(() => {
    if (feedRevision === seenFeedRevision.current) return;
    seenFeedRevision.current = feedRevision;
    refresh();
  }, [feedRevision, refresh]);

  useEffect(() => {
    if (!data) return;
    const expiries = data.items.flatMap((row) =>
      row.status === "fresh" && row.observation
        ? [Date.parse(row.observation.freshUntil)]
        : [],
    );
    if (!expiries.length) return;
    const untilExpiry = Math.min(...expiries) - Date.parse(data.asOf);
    const id = window.setTimeout(refresh, Math.max(untilExpiry + 100, 1000));
    return () => window.clearTimeout(id);
  }, [data, refresh]);

  const messages = {
    recorded: L("Bestandsmeldung gespeichert.", "Supplier stock report saved."),
    unchanged: L(
      "Diese Bestandsmeldung ist bereits gespeichert.",
      "This stock report is already saved.",
    ),
    outdated: L(
      "Eine neuere Bestandsmeldung liegt vor. Sie bleibt gültig.",
      "A newer stock report is available. It remains current.",
    ),
  };
  const statuses = {
    fresh: L("Aktuell", "Fresh"),
    stale: L("Veraltet", "Stale"),
    missing: L("Keine Meldung", "No report"),
  };

  return (
    <section className={styles.stack}>
      <h3>{L("Gemeldete Lieferantenbestände", "Reported supplier stock")}</h3>
      {result && (
        <Alert kind={result === "recorded" ? "success" : "info"}>
          {messages[result]}
        </Alert>
      )}
      {reports.error && (
        <Alert kind="error">{stockError(reports.error, locale)}</Alert>
      )}
      {reports.loading && !data && <Loading label={L("Lädt …", "Loading…")} />}
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={reports.loading}
          onClick={refresh}
        >
          {L("Meldungen aktualisieren", "Refresh reports")}
        </Button>
        {data && (
          <span>
            {L("Geprüft am", "Checked at")}{" "}
            <time dateTime={data.asOf}>{dateTime(data.asOf, locale)}</time>
          </span>
        )}
      </div>
      {purchasing.owner && supplier.active ? (
        <StockPolicy
          path={`${supplierPath}/stock-policy`}
          maxAgeMinutes={data?.maxAgeMinutes}
          locale={locale}
          onSaved={refresh}
        />
      ) : data ? (
        <p>
          {L("Gültigkeitsdauer", "Freshness limit")} {data.maxAgeMinutes}{" "}
          {L("Minuten", "minutes")}
        </p>
      ) : null}
      {data && (
        <>
          {data.items.length ? (
            <SupplierEmbeddedTable
              enabled={studioEnabled}
              definition={supplierStockTable}
              supplierId={supplier.id}
              section="stock"
              rows={data.items}
              rowId={(row) => row.sourceId}
              cell={(row, id) => {
                if (id === "supplierSku")
                  return (
                    <div className={styles.stack}>
                      <strong>{row.supplierSku}</strong>
                      {canWrite && supplier.active && row.active && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setResult(null);
                            setSource(row);
                          }}
                        >
                          {L("Bestand melden", "Report stock")}
                        </Button>
                      )}
                    </div>
                  );
                if (id === "status")
                  return (
                    <div className={styles.actions}>
                      <Badge
                        tone={
                          row.status === "fresh"
                            ? "success"
                            : row.status === "stale"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {statuses[row.status]}
                      </Badge>
                      {!row.active && (
                        <Badge>{L("Archiviert", "Archived")}</Badge>
                      )}
                    </div>
                  );
                const observation = row.observation;
                if (!observation) return null;
                if (id === "quantity")
                  return `${quantityLabel(observation.quantity, locale)} ${observation.unitCode}`;
                if (id === "observedAt")
                  return (
                    <time dateTime={observation.observedAt}>
                      {dateTime(observation.observedAt, locale)} ·{" "}
                      {reportAge(observation.ageSeconds, locale)}
                    </time>
                  );
                return null;
              }}
              fallback={
                <ul
                  className={styles.sourceList}
                  aria-label={L(
                    "Gemeldete Lieferantenbestände",
                    "Reported supplier stock",
                  )}
                >
                  {data.items.map((row) => (
                    <li className={styles.sourceRow} key={row.sourceId}>
                      <div className={styles.field}>
                        <strong>{row.supplierSku}</strong>
                        <div className={styles.actions}>
                          <Badge
                            tone={
                              row.status === "fresh"
                                ? "success"
                                : row.status === "stale"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {statuses[row.status]}
                          </Badge>
                          {!row.active && (
                            <Badge>{L("Archiviert", "Archived")}</Badge>
                          )}
                        </div>
                        {row.observation && (
                          <>
                            <span>
                              {L("Gemeldete Menge", "Reported quantity")}{" "}
                              {quantityLabel(row.observation.quantity, locale)}{" "}
                              {row.observation.unitCode}
                            </span>
                            <span>
                              {L("Gemeldet am", "Reported at")}{" "}
                              <time dateTime={row.observation.observedAt}>
                                {dateTime(row.observation.observedAt, locale)}
                              </time>
                              {" · "}
                              {reportAge(row.observation.ageSeconds, locale)}
                            </span>
                          </>
                        )}
                      </div>
                      {canWrite && supplier.active && row.active && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setResult(null);
                            setSource(row);
                          }}
                        >
                          {L("Bestand melden", "Report stock")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              }
            />
          ) : (
            <Empty title={L("Keine Bezugsquellen", "No supplier sources")} />
          )}
          {(data.total > data.pageSize || page > 1) && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
              <span>
                {L("Seite", "Page")} {page}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={page * data.pageSize >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
          )}
        </>
      )}
      {!studioEnabled && (
        <SupplierFeeds
          supplierPath={supplierPath}
          supplierActive={supplier.active}
          onStockFetched={refresh}
        />
      )}
      {source && (
        <RecordStockDialog
          key={source.sourceId}
          path={path}
          optionsPath={`${supplierPath}/sources/${encodeURIComponent(source.sourceId)}/price-options`}
          requestKey={`orbit.supplier-stock:${identity.user.id}:${path}:${source.sourceId}`}
          source={source}
          locale={locale}
          onClose={() => setSource(null)}
          onSaved={(status) => {
            setResult(status);
            setSource(null);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function StockPolicy({
  path,
  maxAgeMinutes,
  locale,
  onSaved,
}: {
  path: string;
  maxAgeMinutes: number | undefined;
  locale: Locale;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<"saved" | string | null>(null);
  const lock = useRef(false);
  const age = Number(draft ?? maxAgeMinutes);
  const valid =
    maxAgeMinutes !== undefined &&
    Number.isInteger(age) &&
    age >= 1 &&
    age <= 10080;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !valid || age === maxAgeMinutes) return;
    lock.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await put<SupplierStockPolicy>(path, { maxAgeMinutes: age });
      setDraft(null);
      setFeedback("saved");
      onSaved();
    } catch (reason) {
      setFeedback(stockError(reason, locale));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <details>
      <summary>
        {L("Frischegrenze einstellen", "Configure freshness limit")}
      </summary>
      <form className={styles.stack} onSubmit={submit}>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className="field-label">
              {L("Gültigkeitsdauer in Minuten", "Freshness limit in minutes")}
            </span>
            <Input
              required
              type="number"
              min={1}
              max={10080}
              step={1}
              value={draft ?? String(maxAgeMinutes ?? "")}
              disabled={pending || maxAgeMinutes === undefined}
              onChange={(event) => {
                setDraft(event.target.value);
                setFeedback(null);
              }}
            />
          </label>
        </div>
        <div>
          <Button
            type="submit"
            disabled={pending || !valid || age === maxAgeMinutes}
          >
            {L("Frischegrenze speichern", "Save freshness limit")}
          </Button>
        </div>
        {feedback && (
          <Alert kind={feedback === "saved" ? "success" : "error"}>
            {feedback === "saved"
              ? L("Frischegrenze gespeichert.", "Freshness limit saved.")
              : feedback}
          </Alert>
        )}
      </form>
    </details>
  );
}

function RecordStockDialog({
  path,
  optionsPath,
  requestKey,
  source,
  locale,
  onClose,
  onSaved,
}: {
  path: string;
  optionsPath: string;
  requestKey: string;
  source: SourceStock;
  locale: Locale;
  onClose: () => void;
  onSaved: (status: RecordStatus) => void;
}) {
  const L = label(locale);
  const [quantity, setQuantity] = useState("");
  const [unitCode, setUnit] = useState(source.observation?.unitCode ?? "");
  const [observed, setObserved] = useState(() => localDateTime(new Date()));
  const [requestId, setRequestId] = useState(() =>
    readImportRequestId(requestKey),
  );
  const [needsCheck, setNeedsCheck] = useState(Boolean(requestId));
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const lock = useRef(false);
  const options = useScopedResource<{ units: PurchasePriceUnit[] }>(
    optionsPath,
  );
  const units = options.data?.units ?? [];
  const selectedUnit =
    units.find((unit) => unit.unitCode === unitCode)?.unitCode ??
    units[0]?.unitCode ??
    "";
  const normalized = quantity.trim().replace(",", ".");
  const validQuantity = /^\d{1,12}(?:\.\d{1,6})?$/.test(normalized);

  function remember(id: string | null) {
    setRequestId(id);
    writeImportRequestId(requestKey, id);
  }

  function complete(receipt: SupplierStockReceipt) {
    const row = receipt.rows.find(
      ({ sourceId }) => sourceId === source.sourceId,
    );
    if (!row) {
      setFeedback(
        L(
          "Die Meldung konnte nicht bestätigt werden.",
          "The stock report could not be confirmed.",
        ),
      );
      setNeedsCheck(true);
      return;
    }
    remember(null);
    onSaved(row.status);
  }

  async function check() {
    if (!requestId || lock.current) return;
    lock.current = true;
    setPending(true);
    setFeedback(null);
    try {
      complete(
        await api<SupplierStockReceipt>(`${path}/by-request/${requestId}`),
      );
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) {
        setNeedsCheck(false);
        setFeedback(
          L(
            "Noch keine Meldung gespeichert. Du kannst dieselbe Meldung erneut senden.",
            "No report has been saved yet. You can resend the same report.",
          ),
        );
      } else {
        setFeedback(stockError(reason, locale));
      }
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || needsCheck || !validQuantity || !selectedUnit) return;
    const observedTime = new Date(observed);
    if (
      !Number.isFinite(observedTime.getTime()) ||
      observedTime.getTime() > Date.now() ||
      localDateTime(observedTime) !==
        (observed.length === 16 ? `${observed}:00` : observed)
    ) {
      setFeedback(
        L(
          "Wähle einen gültigen Meldezeitpunkt bis jetzt.",
          "Choose a valid report time up to now.",
        ),
      );
      return;
    }
    lock.current = true;
    setPending(true);
    setFeedback(null);
    const id = requestId ?? crypto.randomUUID();
    remember(id);
    const input: RecordSupplierStock = {
      requestId: id,
      observedAt: observedTime.toISOString(),
      rows: [
        {
          sourceId: source.sourceId,
          quantity: normalized,
          unitCode: selectedUnit,
        },
      ],
    };
    try {
      complete(await post<SupplierStockReceipt>(path, input));
    } catch (reason) {
      if (
        supplierImportRequestUncertain(reason) ||
        (reason instanceof ApiError && reason.code === "RETRY_CONFLICT")
      ) {
        setNeedsCheck(true);
        setFeedback(
          L(
            "Prüfe, ob die Meldung gespeichert wurde.",
            "Check whether the stock report was saved.",
          ),
        );
      } else {
        remember(null);
        setFeedback(stockError(reason, locale));
      }
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Lieferantenbestand melden", "Report supplier stock")}
      description={source.supplierSku}
      onClose={() => {
        if (!lock.current) onClose();
      }}
    >
      <div className={styles.stack}>
        {feedback && <Alert kind="info">{feedback}</Alert>}
        {needsCheck ? (
          <div>
            <Button type="button" disabled={pending} onClick={check}>
              {L("Gespeicherte Meldung prüfen", "Check saved report")}
            </Button>
          </div>
        ) : (
          <>
            {options.error && (
              <Alert kind="error">{stockError(options.error, locale)}</Alert>
            )}
            {options.loading && (
              <Loading label={L("Einheiten laden …", "Loading units…")} />
            )}
            {!!units.length && (
              <form className={styles.stack} onSubmit={submit}>
                <fieldset className={styles.formGrid} disabled={pending}>
                  <label className={styles.field}>
                    <span className="field-label">
                      {L("Gemeldete Menge", "Reported quantity")}
                    </span>
                    <Input
                      required
                      inputMode="decimal"
                      maxLength={19}
                      pattern="[0-9]{1,12}([.,][0-9]{1,6})?"
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className="field-label">
                      {L("Einkaufseinheit", "Purchasing unit")}
                    </span>
                    <select
                      className="input"
                      value={selectedUnit}
                      onChange={(event) => setUnit(event.target.value)}
                    >
                      {units.map((unit) => (
                        <option key={unit.unitCode} value={unit.unitCode}>
                          {unit.unitCode}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span className="field-label">
                      {L(
                        "Meldezeitpunkt (Ortszeit)",
                        "Report time (local time)",
                      )}
                    </span>
                    <Input
                      required
                      type="datetime-local"
                      step={1}
                      value={observed}
                      onChange={(event) => setObserved(event.target.value)}
                    />
                  </label>
                </fieldset>
                <div>
                  <Button
                    type="submit"
                    disabled={pending || !validQuantity || !observed}
                  >
                    {L("Bestandsmeldung speichern", "Save stock report")}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
