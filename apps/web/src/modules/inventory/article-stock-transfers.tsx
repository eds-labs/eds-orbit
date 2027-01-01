"use client";

import { unitLabelForCode } from "./unit-label";
import { useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  StockCorrectionInput,
  StockCorrectionPreview,
  StockCorrectionResult,
  StockTransfer,
  StockTransferInput,
  StockTransferList,
  StockTransferPreview,
  StockTransferResult,
} from "../../../../../packages/schemas/src/inventory-stock-operations";
import type { ArticleDetail, InventoryUnit, StockPosition } from "./api";
import type { TrackingPage } from "@/lib/inventory-tracking";
import type { WarehouseCatalog } from "./warehouse-api";
import { useInventoryQuery } from "./use-inventory-query";

type Action = "dispatch" | "receive" | "cancel" | "return";
type L = (de: string, en: string) => string;
type Review = {
  path: string;
  body: object;
  details: string[];
};
type History = {
  items: { id: string; kind: string; delta: number; reason: string; createdAt: string }[];
  nextCursor: string | null;
};

function errorMessage(error: unknown, l: L) {
  if (!(error instanceof ApiError) || error.status >= 500)
    return l("Ergebnis unbekannt. Sende denselben Auftrag erneut.", "Result unknown. Retry the same request.");
  if ([401, 403, 404].includes(error.status))
    return l("Diese Aktion ist hier nicht verfügbar.", "This action is unavailable here.");
  if (error.code === "RETRY_CONFLICT")
    return l("Der Auftrag wurde mit anderen Angaben verwendet.", "This request was already used with different details.");
  if (error.code.includes("STALE") || error.code.includes("VERSION"))
    return l("Der Bestand hat sich geändert. Prüfe den Auftrag erneut.", "Stock changed. Review the request again.");
  return l("Prüfe freien Bestand, Status, Menge und Rückverfolgung.", "Check available stock, status, quantity and trace details.");
}

export function ArticleStockTransfers({
  initiallyOpen = false,
  base, article, locale, unitCatalog, warehouses, positionName, canWrite, onChanged, correctionOnly = false,
}: {
  initiallyOpen?: boolean;
  base: string;
  article: ArticleDetail;
  locale: Locale;
  unitCatalog?: readonly InventoryUnit[];
  warehouses: WarehouseCatalog | null;
  positionName: (position: StockPosition) => string;
  canWrite: boolean;
  correctionOnly?: boolean;
  onChanged: () => void;
}) {
  const l: L = (de, en) => (locale === "de" ? de : en);
  const title = correctionOnly
    ? l("Bestandskorrektur", "Stock correction")
    : l("Umlagerungen und Korrekturen", "Transfers and corrections");
  const unit = unitLabelForCode(article.baseUnitCode ?? article.unit, locale, unitCatalog);
  const amount = (quantity: number) => `${new Intl.NumberFormat(locale).format(quantity)} ${unit}`;
  const signed = (quantity: number) => `${new Intl.NumberFormat(locale, { signDisplay: "exceptZero" }).format(quantity)} ${unit}`;
  const [open, setOpen] = useState(initiallyOpen);
  const [kind, setKind] = useState<"transfers" | "correction">(correctionOnly ? "correction" : "transfers");
  const [sourceId, setSourceId] = useState("");
  const [cursor, setCursor] = useState("");
  const [traceCursor, setTraceCursor] = useState("");
  const [historyCursor, setHistoryCursor] = useState("");
  const [review, setReview] = useState<Review>();
  const [action, setAction] = useState<{ transfer: StockTransfer; name: Action }>();
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [reversalId, setReversalId] = useState("");
  const lock = useRef(false);
  const tracked = !!article.trackingMode && article.trackingMode !== "none";
  const articlePath = `${base}/articles/${encodeURIComponent(article.id)}`;
  const transferPath = `${base}/stock-transfers`;
  const transfers = useInventoryQuery<StockTransferList>(open && kind === "transfers"
    ? `${transferPath}?articleId=${encodeURIComponent(article.id)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    : null);
  const trace = useInventoryQuery<TrackingPage>(open && tracked && sourceId && !review
    ? `${articlePath}/tracking${traceCursor ? `?traceCursor=${encodeURIComponent(traceCursor)}` : ""}`
    : null);
  const history = useInventoryQuery<History>(
    open && kind === "correction" && sourceId && !review
      ? `${base}/stock-items/${encodeURIComponent(sourceId)}/history${historyCursor ? `?cursor=${encodeURIComponent(historyCursor)}` : ""}`
      : null,
  );
  const locations = new Set(warehouses?.locations.filter((location) =>
    location.active && location.zone !== "quarantine" &&
    warehouses.warehouses.some((warehouse) => warehouse.id === location.warehouseId &&
      warehouse.active && warehouse.type === "standard"),
  ).map(({ id }) => id));
  const positions = article.positions.filter((position) => position.locationId && locations.has(position.locationId));
  const positionLabel = (id: string) => {
    const position = article.positions.find((value) => value.id === id);
    return position ? positionName(position) : id;
  };
  const labels: Record<Action, string> = {
    dispatch: l("Versenden", "Dispatch"),
    receive: l("Empfangen", "Receive"),
    cancel: l("Entwurf stornieren", "Cancel draft"),
    return: l("Zur Quelle zurückführen", "Return to source"),
  };
  const statuses: Record<StockTransfer["status"], string> = {
    draft: l("Entwurf", "Draft"),
    dispatched: l("Unterwegs", "Dispatched"),
    partially_received: l("Teilweise empfangen", "Partially received"),
    received: l("Empfangen", "Received"),
    canceled: l("Storniert", "Canceled"),
    returned: l("Zurückgeführt", "Returned"),
  };
  const sourceTraces = trace.fresh?.items.filter((value) => value.itemId === sourceId &&
    (kind === "correction" || value.onHand > value.reserved));
  const correctionHistory = history.fresh?.items.filter(({ kind }) => kind === "correction") ?? [];
  const reversal = correctionHistory.find(({ id }) => id === reversalId);

  function pickSource(id: string) {
    setSourceId(id);
    setTraceCursor("");
    setHistoryCursor("");
    setReversalId("");
  }

  function switchKind(value: typeof kind) {
    setKind(value);
    setError("");
    setSuccess("");
    setAction(undefined);
    pickSource("");
  }

  function close() {
    if (lock.current) return;
    if (!uncertain) {
      setAction(undefined);
      setReview(undefined);
      setError("");
      setSuccess("");
    }
    setOpen(false);
  }

  async function run(operation: () => Promise<void>, commit = false) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    try {
      await operation();
      setUncertain(false);
    } catch (reason) {
      setError(errorMessage(reason, l));
      const unknownResult = !(reason instanceof ApiError) || reason.status >= 500;
      setUncertain(commit && unknownResult);
      if (commit && !unknownResult) {
        setReview(undefined);
        setAction(undefined);
        transfers.refresh();
      }
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    const requestId = crypto.randomUUID();
    const reason = value("reason");
    const quantity = Number(value("quantity"));
    const traceId = value("traceId") || undefined;
    const traceIdentity = sourceTraces?.find(({ id }) => id === traceId);
    const traceDetails = traceIdentity
      ? [traceIdentity.lotCode, traceIdentity.serial, traceIdentity.expiresOn].filter(Boolean).join(" · ")
      : "";

    void run(async () => {
      if (action) {
        const { transfer, name } = action;
        const partial = name === "receive" || name === "return";
        const path = `${transferPath}/${transfer.id}/${name}`;
        setReview({
          path,
          body: { requestId, version: transfer.version, reason, ...(partial ? { quantity } : {}) },
          details: [labels[name], `${positionLabel(transfer.sourceItemId)} → ${positionLabel(transfer.destinationItemId)}`, ...(partial ? [amount(quantity)] : []), reason],
        });
      } else if (kind === "correction") {
        const path = `${base}/stock-items/${sourceId}/corrections`;
        const payload: StockCorrectionInput = {
          delta: reversal ? -reversal.delta : quantity,
          reason,
          ...(traceId ? { traceId } : {}),
          ...(reversal ? { reversesMovementId: reversal.id } : {}),
        };
        const preview = await post<StockCorrectionPreview>(`${path}/preview`, payload);
        setReview({
          path, body: { ...payload, requestId, previewToken: preview.previewToken },
          details: [positionLabel(sourceId), `${amount(preview.currentQuantity)} → ${amount(preview.resultQuantity)} (${signed(payload.delta)})`, ...(traceDetails ? [traceDetails] : []), reason],
        });
      } else {
        const payload: StockTransferInput = {
          mode: value("mode") === "direct" ? "direct" : "transit",
          sourceItemId: sourceId,
          destinationItemId: value("destination"),
          quantity,
          reason,
          ...(traceId ? { sourceTraceId: traceId } : {}),
        };
        const preview = await post<StockTransferPreview>(`${transferPath}/preview`, payload);
        setReview({
          path: transferPath, body: { ...payload, requestId, previewToken: preview.previewToken },
          details: [
            payload.mode === "direct" ? l("Direkte Umbuchung", "Direct transfer") : l("Entwurf für Transit anlegen", "Create transit draft"),
            `${positionLabel(payload.sourceItemId)} → ${positionLabel(payload.destinationItemId)}`,
            `${amount(quantity)} · ${l("Frei an der Quelle", "Available at source")} ${amount(preview.sourceAvailable)}`,
            ...(traceDetails ? [traceDetails] : []),
            reason,
          ],
        });
      }
    });
  }

  function confirm() {
    if (!review) return;
    void run(async () => {
      const result = await post<StockTransferResult | StockCorrectionResult>(review.path, review.body);
      setReview(undefined);
      setAction(undefined);
      if ("transfer" in result) {
        setSuccess(l("Umlagerung gespeichert.", "Transfer saved."));
        setCursor("");
        transfers.refresh();
      } else {
        setSuccess(l("Korrektur gebucht.", "Correction recorded."));
        history.refresh();
      }
      onChanged();
    }, true);
  }

  function loadAction(transfer: StockTransfer, name: Action) {
    setAction({ transfer, name });
    setError("");
    setSuccess("");
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>{title}</Button>
      {open && (
        <Modal title={title} onClose={close} wide>
          <div className="work-stack min-w-0" aria-busy={pending}>
            {error && <Alert kind="error">{error}</Alert>}
            {success && <Alert kind="success">{success}</Alert>}
            {review ? (
              <div className="work-stack">
                <h3>{l("Buchung prüfen", "Review booking")}</h3>
                <ul className="[overflow-wrap:anywhere]">
                  {review.details.map((detail, index) => <li key={index}>{detail}</li>)}
                </ul>
                <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                  <Button type="button" onClick={confirm} disabled={pending || !canWrite}>
                    {uncertain ? l("Erneut bestätigen", "Retry confirmation") : l("Buchung bestätigen", "Confirm booking")}
                  </Button>
                  {!uncertain && <Button type="button" variant="outline" disabled={pending} onClick={() => setReview(undefined)}>
                    {l("Zurück", "Back")}
                  </Button>}
                </div>
              </div>
            ) : (
              <>
                {!action && canWrite && !correctionOnly && (
                  <label className="field-label">
                    {l("Vorgang", "Operation")}
                    <select className="input" value={kind} onChange={(event) => switchKind(event.target.value === "correction" ? "correction" : "transfers")}>
                      <option value="transfers">{l("Umlagerungen", "Transfers")}</option>
                      <option value="correction">{l("Bestandskorrektur", "Stock correction")}</option>
                    </select>
                  </label>
                )}
                {kind === "transfers" && !action && (
                  <section className="work-stack" aria-label={l("Umlagerungen", "Transfers")}>
                    {transfers.loading && <p>{l("Umlagerungen werden geladen.", "Loading transfers.")}</p>}
                    {transfers.error && <Alert kind="error">{l("Umlagerungen konnten nicht geladen werden.", "Could not load transfers.")}</Alert>}
                    {transfers.fresh?.items.length === 0 && <p>{l("Keine Umlagerungen vorhanden.", "No transfers recorded.")}</p>}
                    {transfers.fresh?.items.map((transfer) => {
                      const remaining = transfer.dispatched - transfer.received - transfer.returned;
                      const availableActions: Action[] = transfer.status === "draft"
                        ? ["dispatch", "cancel"]
                        : ["dispatched", "partially_received"].includes(transfer.status) && remaining > 0
                          ? ["receive", "return"] : [];
                      return (
                        <article key={transfer.id} className="work-stack border-t pt-2 [overflow-wrap:anywhere]">
                          <h3>{positionLabel(transfer.sourceItemId)} → {positionLabel(transfer.destinationItemId)}</h3>
                          <p>{statuses[transfer.status]} · {amount(transfer.quantity)} · {transfer.reason}</p>
                          <time dateTime={transfer.createdAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(transfer.createdAt))}</time>
                          {transfer.sourceTraceId && (
                            <p>{l("Rückverfolgungs-ID", "Trace ID")} {transfer.sourceTraceId}</p>
                          )}
                          {transfer.mode === "transit" && <p>{l("Empfangen", "Received")} {amount(transfer.received)} · {l("In Umlagerung", "In transit")} {amount(remaining)} · {l("Zurückgeführt", "Returned")} {amount(transfer.returned)}</p>}
                          {canWrite && availableActions.length > 0 && (
                            <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                              {availableActions.map((name) => <Button key={name} type="button" variant="outline" onClick={() => loadAction(transfer, name)}>{labels[name]}</Button>)}
                            </div>
                          )}
                        </article>
                      );
                    })}
                    <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                      {cursor && <Button type="button" variant="outline" onClick={() => setCursor("")}>{l("Neueste anzeigen", "Show latest")}</Button>}
                      {transfers.fresh?.nextCursor && <Button type="button" variant="outline" onClick={() => setCursor(transfers.fresh?.nextCursor ?? "")}>{l("Ältere anzeigen", "Show older")}</Button>}
                    </div>
                  </section>
                )}
                {canWrite && (action || positions.length >= (kind === "correction" ? 1 : 2)) && (
                  <form className="work-stack" onSubmit={prepare}>
                    <h3>{action ? labels[action.name] : kind === "correction" ? l("Bestand korrigieren", "Correct stock") : l("Umlagerung anlegen", "Create transfer")}</h3>
                    <fieldset className="work-stack min-w-0" disabled={pending}>
                      {!action && (
                        <>
                          {kind === "transfers" && <label className="field-label">
                            {l("Umlagerungsart", "Transfer type")}
                            <select className="input" name="mode">
                              <option value="transit">{l("Mit Versand und Empfang", "Dispatch and receive")}</option>
                              <option value="direct">{l("Direkte Umbuchung", "Direct transfer")}</option>
                            </select>
                          </label>}
                          <label className="field-label">
                            {kind === "transfers" ? l("Quellposition", "Source position") : l("Lagerposition", "Stock position")}
                            <select className="input" value={sourceId} required onChange={(event) => pickSource(event.target.value)}>
                              <option value="">{l("Position wählen", "Select position")}</option>
                              {positions.map((position) => <option key={position.id} value={position.id}>{positionName(position)}</option>)}
                            </select>
                          </label>
                          {kind === "transfers" && <label className="field-label">
                            {l("Zielposition", "Destination position")}
                            <select className="input" name="destination" key={sourceId} required>
                              <option value="">{l("Position wählen", "Select position")}</option>
                              {positions.filter(({ id }) => id !== sourceId).map((position) => <option key={position.id} value={position.id}>{positionName(position)}</option>)}
                            </select>
                          </label>}
                          {tracked && sourceId && <>
                            <label className="field-label">
                              {l("Charge oder Serie", "Lot or serial")}
                              <select className="input" name="traceId" required key={`${sourceId}:${traceCursor}`}>
                                <option value="">{l("Identität wählen", "Select identity")}</option>
                                {sourceTraces?.map((row) => <option key={row.id} value={row.id}>
                                  {[row.lotCode, row.serial, row.expiresOn, amount(row.onHand)].filter(Boolean).join(" · ")}
                                </option>)}
                              </select>
                            </label>
                            {traceCursor && <Button variant="outline" type="button" onClick={() => setTraceCursor("")}>{l("Neueste Identitäten", "Latest identities")}</Button>}
                            {trace.fresh?.nextTraceCursor && <Button variant="outline" type="button" onClick={() => setTraceCursor(trace.fresh?.nextTraceCursor ?? "")}>{l("Weitere Identitäten", "More identities")}</Button>}
                          </>}
                          {kind === "correction" && sourceId && <>
                            <label className="field-label">
                              {l("Frühere Korrektur gegenbuchen", "Reverse an earlier correction")}
                              <select className="input" value={reversalId} onChange={(event) => setReversalId(event.target.value)}>
                                <option value="">{l("Neue Korrektur", "New correction")}</option>
                                {correctionHistory.map((movement) => <option key={movement.id} value={movement.id}>
                                  {new Intl.DateTimeFormat(locale).format(new Date(movement.createdAt))} · {signed(movement.delta)} · {movement.reason}
                                </option>)}
                              </select>
                            </label>
                            {historyCursor && <Button variant="outline" type="button" onClick={() => { setHistoryCursor(""); setReversalId(""); }}>{l("Neueste Korrekturen", "Latest corrections")}</Button>}
                            {history.fresh?.nextCursor && <Button variant="outline" type="button" onClick={() => { setHistoryCursor(history.fresh?.nextCursor ?? ""); setReversalId(""); }}>{l("Ältere Korrekturen", "Older corrections")}</Button>}
                          </>}
                        </>
                      )}
                      {(!action || action.name === "receive" || action.name === "return") && (
                        <label className="field-label">
                          {kind === "correction" ? l("Bestandsänderung", "Stock change") : l("Menge", "Quantity")} ({unit})
                          {reversal
                            ? <Input key={reversal.id} name="quantity" value={-reversal.delta} readOnly />
                            : <Input key="quantity" name="quantity" type="number" step={1} required
                                min={kind === "correction" ? -1_000_000 : 1}
                                max={action ? action.transfer.dispatched - action.transfer.received - action.transfer.returned : 1_000_000} />}
                        </label>
                      )}
                      <label className="field-label">
                        {l("Grund", "Reason")}
                        <Input name="reason" required maxLength={500} />
                      </label>
                      <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                        <Button type="submit">{l("Buchung prüfen", "Review booking")}</Button>
                        {action && <Button type="button" variant="outline" onClick={() => setAction(undefined)}>{l("Zurück", "Back")}</Button>}
                      </div>
                    </fieldset>
                  </form>
                )}
                {canWrite && !action && positions.length < (kind === "correction" ? 1 : 2) && (
                  <p>{kind === "correction" ? l("Lege zuerst eine aktive Standardlagerposition an.", "Add an active standard warehouse position first.")
                    : l("Eine Umlagerung benötigt zwei aktive Standardlagerpositionen.", "A transfer requires two active standard warehouse positions.")}</p>
                )}
                <Button type="button" variant="outline" disabled={pending} onClick={close}>{l("Schließen", "Close")}</Button>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
