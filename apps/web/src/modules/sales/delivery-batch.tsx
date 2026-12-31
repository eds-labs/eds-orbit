"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  SALES_DELIVERY_BATCH_LIMIT,
  salesDeliveryBatchListView,
  salesDeliveryBatchView,
  type SalesDeliveryBatch,
  type SalesDeliveryBatchEntry,
  type SalesDeliveryBatchSummary,
} from "../../../../../packages/schemas/src/sales-delivery-batch";
import { financePath } from "./api";
import { FollowupMetrics, FollowupReview } from "./followup-review";
import { displaySalesQuantity } from "./sales-position-values";
import { useSalesWork } from "./work-tabs";

type Status = SalesDeliveryBatchEntry["status"];
type Localize = (de: string, en: string) => string;
type Selection = { id: string; orderIds: readonly string[]; dispatch?: true };
type Uncertain = Readonly<Record<string, string>>;
type View =
  { kind: "history" } | { kind: "batch"; id: string; selection?: Selection };
const statuses = [
  "ready",
  "succeeded",
  "skipped",
  "failed",
  "unknown",
] as const;
const emptyUncertain: Uncertain = {};
const noUncertain = () => emptyUncertain;
const uncertaintyField = "uncertain";

function statusText(status: Status, L: Localize) {
  switch (status) {
    case "ready":
      return L("Buchungsbereit", "Ready to book");
    case "succeeded":
      return L("Gebucht", "Booked");
    case "skipped":
      return L("Übersprungen", "Skipped");
    case "failed":
      return L("Fehlgeschlagen", "Failed");
    case "unknown":
      return L("Ausgang unbekannt", "Outcome unknown");
  }
}

function statusTone(status: Status) {
  if (status === "succeeded") return "success";
  if (status === "failed") return "danger";
  if (status === "unknown") return "warning";
  return "neutral";
}

function lostAccess(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function operationError(error: unknown, L: Localize) {
  return lostAccess(error)
    ? L(
        "Der Liefervorgang ist für dich nicht verfügbar.",
        "This delivery batch is unavailable to you.",
      )
    : L(
        "Der Liefervorgang konnte nicht geladen oder aktualisiert werden.",
        "The delivery batch could not be loaded or updated.",
      );
}

function entryReason(code: string | undefined, L: Localize) {
  switch (code) {
    case "DELIVERY_BATCH_NOT_BOOKABLE":
    case "DELIVERY_ORDER_CLOSED":
      return L("Keine lieferbare Menge.", "No quantity available to deliver.");
    case "SALES_ORDER_DRAFT_NOT_RELEASED":
      return L(
        "Der Auftrag ist noch nicht freigegeben.",
        "The order has not been released.",
      );
    case "ORDER_DIRECT_FULFILLMENT":
      return L(
        "Direktversand hat einen eigenen Ablauf.",
        "Direct shipment uses its own workflow.",
      );
    case "ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED":
      return L(
        "Bestätige die Kommissionierung vor der Buchung.",
        "Confirm the pick before booking.",
      );
    case "DELIVERY_BATCH_NOT_POSTED":
      return L(
        "Für diesen Versuch wurde keine Lieferung gebucht.",
        "This attempt did not book a delivery.",
      );
    case "DELIVERY_PREVIEW_CHANGED":
    case "DELIVERY_STOCK_UNAVAILABLE":
    case "ORDER_VERSION_CONFLICT":
      return L(
        "Bestand oder Auftrag haben sich seit der Vorschau geändert.",
        "Stock or the order changed after the preview.",
      );
    case "PRODUCT_OPERATION_BLOCKED":
    case "PRODUCT_OPERATION_INCOMPLETE":
    case "ORDER_PHYSICAL_DESTINATION_REQUIRED":
      return L(
        "Produkt- oder Lieferregeln verhindern diese Buchung.",
        "Product or delivery rules prevent this booking.",
      );
    case "DELIVERY_BATCH_INVENTORY_UNAVAILABLE":
      return L(
        "Der Lagerzugriff ist nicht verfügbar.",
        "Inventory access is unavailable.",
      );
    case "FORBIDDEN":
    case "MODULE_DISABLED":
    case "MODULE_NOT_AVAILABLE":
    case "MODULE_ENTITLEMENT_REQUIRED":
    case "NOT_FOUND":
      return L(
        "Der Auftrag oder der nötige Zugriff ist nicht verfügbar.",
        "The order or required access is unavailable.",
      );
    default:
      return code
        ? L(
            "Die Lieferung konnte nicht gebucht werden.",
            "The delivery could not be booked.",
          )
        : undefined;
  }
}

function summarize(
  counts: SalesDeliveryBatchSummary["counts"],
  L: Localize,
  locale: string,
) {
  const format = new Intl.NumberFormat(locale);
  return statuses
    .filter((status) => counts[status] > 0)
    .map(
      (status) => `${format.format(counts[status])} ${statusText(status, L)}`,
    )
    .join(" · ");
}

export function DeliveryBatchAction(props: {
  orderIds: readonly string[];
  dispatch?: true;
  onChange: () => void;
}) {
  const { identity, project } = useWorkspace();
  return (
    <ScopedDeliveryBatchAction
      key={`${identity.user.id}:${project.workspaceId}:${project.id}`}
      {...props}
    />
  );
}

function ScopedDeliveryBatchAction({
  orderIds,
  dispatch,
  onChange,
}: {
  orderIds: readonly string[];
  dispatch?: true;
  onChange: () => void;
}) {
  const { identity, locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const work = useSalesWork();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const path = `${financePath(project.id)}/sales/delivery-batches`;
  const [view, setView] = useState<View>();
  const [batch, setBatch] = useState<SalesDeliveryBatch>();
  const [history, setHistory] = useState<SalesDeliveryBatchSummary[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const operation = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const batchList = useRef<HTMLUListElement>(null);
  const focusOrder = useRef<string>(null);
  const batchKey = (id: string) => `sales-delivery-batch:${id}`;
  const sessionKey = (id: string) =>
    [batchKey(id), identity.user.id, project.workspaceId, project.id].join(":");
  const activeKey = view?.kind === "batch" ? batchKey(view.id) : null;
  const uncertain = useSyncExternalStore(
    work.subscribe,
    activeKey
      ? () => work.read(activeKey, uncertaintyField, emptyUncertain)
      : noUncertain,
    noUncertain,
  );
  useEffect(() => () => operation.current?.abort(), []);
  const queuedId = batch?.entries.some(({ queued }) => queued)
    ? batch.id
    : undefined;
  const refreshOrders = useRef(onChange);
  useEffect(() => {
    refreshOrders.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (!queuedId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!operation.current) {
        try {
          const latest = salesDeliveryBatchView.parse(
            await api<unknown>(`${path}/${queuedId}`, {
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(8000),
              ]),
            }),
          );
          if (controller.signal.aborted) return;
          setBatch(latest);
          setError(undefined);
          if (!latest.entries.some(({ queued }) => queued)) {
            refreshOrders.current();
            return;
          }
        } catch {
          if (controller.signal.aborted) return;
          setError(
            L(
              "Der Buchungsstatus konnte vorübergehend nicht geladen werden.",
              "The booking status is temporarily unavailable.",
            ),
          );
        }
      }
      timer = setTimeout(() => void poll(), 1200);
    }
    timer = setTimeout(() => void poll(), 1200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, queuedId, locale]);

  useEffect(() => {
    if (pending) return;
    const target = focusOrder.current
      ? batchList.current?.querySelector<HTMLElement>(
          `[data-order-id="${CSS.escape(focusOrder.current)}"]`,
        )
      : heading.current;
    target?.focus({ preventScroll: true });
    focusOrder.current = null;
  }, [batch?.id, view?.kind, pending]);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setError(undefined);
    setPending(true);
    try {
      await task(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(operationError(failure, L));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function readBatch(
    id: string,
    signal: AbortSignal,
    selection?: Selection,
  ) {
    const response = salesDeliveryBatchView.parse(
      await api<unknown>(selection ? path : `${path}/${id}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
        ...(selection && {
          method: "POST",
          body: JSON.stringify(selection),
        }),
      }),
    );
    if (response.id !== id) throw new Error("Unexpected delivery batch");
    restoreUncertain(response);
    setBatch(response);
    return response;
  }

  async function readHistory(signal: AbortSignal) {
    const response = salesDeliveryBatchListView.parse(
      await api<unknown>(path, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      }),
    );
    setHistory(response.items);
  }

  function previewSelected() {
    if (
      operation.current ||
      orderIds.length < 2 ||
      orderIds.length > SALES_DELIVERY_BATCH_LIMIT
    )
      return;
    const selection = {
      id: crypto.randomUUID(),
      orderIds: [...orderIds],
      ...(dispatch && { dispatch }),
    };
    setBatch(undefined);
    setView({ kind: "batch", id: selection.id, selection });
    void run(async (signal) => {
      await readBatch(selection.id, signal, selection);
    });
  }

  function showHistory() {
    if (operation.current) return;
    setHistory(undefined);
    setView({ kind: "history" });
    void run(readHistory);
  }

  function showBatch(id: string) {
    if (operation.current) return;
    setBatch(undefined);
    setView({ kind: "batch", id });
    void run(async (signal) => {
      await readBatch(id, signal);
    });
  }

  function finish() {
    if (operation.current) return;
    setView(undefined);
    setBatch(undefined);
    setHistory(undefined);
    setError(undefined);
  }

  function saveUncertain(id: string, value: Uncertain) {
    work.write(batchKey(id), uncertaintyField, value, emptyUncertain);
    try {
      if (Object.keys(value).length)
        sessionStorage.setItem(sessionKey(id), JSON.stringify(value));
      else sessionStorage.removeItem(sessionKey(id));
    } catch {
      // The server receipt and this tab's in-memory state remain available.
    }
  }

  function restoreUncertain(batch: SalesDeliveryBatch) {
    const current = work.read(
      batchKey(batch.id),
      uncertaintyField,
      emptyUncertain,
    );
    let restored: Uncertain = current;
    try {
      const raw = sessionStorage.getItem(sessionKey(batch.id));
      if (raw) restored = { ...JSON.parse(raw), ...current };
    } catch {
      // Storage is optional and its values never authorize a booking.
    }
    const pending = Object.fromEntries(
      batch.entries.flatMap(({ status, orderId, attemptId }) =>
        status === "ready" && attemptId && restored[orderId] === attemptId
          ? [[orderId, attemptId]]
          : [],
      ),
    );
    saveUncertain(
      batch.id,
      Object.keys(pending).length ? pending : emptyUncertain,
    );
  }

  function markUncertain(
    id: string,
    orderId: string,
    attemptId: string | null,
  ) {
    const previous = work.read(batchKey(id), uncertaintyField, emptyUncertain);
    const next = { ...previous };
    if (attemptId) next[orderId] = attemptId;
    else delete next[orderId];
    saveUncertain(id, Object.keys(next).length ? next : emptyUncertain);
  }

  function statusOf(entry: SalesDeliveryBatchEntry): Status {
    return entry.status === "ready" &&
      entry.attemptId &&
      uncertain[entry.orderId] === entry.attemptId
      ? "unknown"
      : entry.status;
  }

  async function postToEntry(
    id: string,
    orderId: string,
    operationName: "reconcile" | "retry-preview",
    data: object,
    signal: AbortSignal,
  ) {
    const next = salesDeliveryBatchView.parse(
      await api<unknown>(`${path}/${id}/orders/${orderId}/${operationName}`, {
        method: "POST",
        body: JSON.stringify(data),
        signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
      }),
    );
    const result = next.entries.find((entry) => entry.orderId === orderId);
    if (next.id !== id || !result)
      throw new Error("Unexpected delivery batch entry");
    setBatch(next);
    return result;
  }

  function book(entries: readonly SalesDeliveryBatchEntry[]) {
    if (!batch || !entries.length) return;
    const id = batch.id;
    focusOrder.current = entries.length === 1 ? entries[0]!.orderId : null;
    const approved = entries.flatMap(({ orderId, attemptId, preview }) =>
      attemptId && preview
        ? [{ orderId, attemptId, approvalHash: preview.approvalHash }]
        : [],
    );
    if (!approved.length) return;
    void run(async (signal) => {
      const updated = salesDeliveryBatchView.parse(
        await api<unknown>(`${path}/${id}/confirm`, {
          method: "POST",
          body: JSON.stringify({ confirmed: true, entries: approved }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
        }),
      );
      setBatch(updated);
      if (!updated.entries.some(({ queued }) => queued)) onChange();
    });
  }

  function reconcile(entry: SalesDeliveryBatchEntry) {
    const { attemptId, orderId, preview } = entry;
    if (!batch || !attemptId || !preview || statusOf(entry) !== "unknown")
      return;
    const id = batch.id;
    void run(async (signal) => {
      const result = await postToEntry(
        id,
        orderId,
        "reconcile",
        {
          attemptId,
          approvalHash: preview.approvalHash,
        },
        signal,
      );
      if (result.status !== "ready" && result.status !== "unknown")
        markUncertain(id, orderId, null);
      if (result.status === "succeeded" && !signal.aborted) onChange();
    });
  }

  function previewRetry(entry: SalesDeliveryBatchEntry) {
    const { attemptId, orderId } = entry;
    if (!batch || !attemptId || entry.status !== "failed") return;
    const id = batch.id;
    focusOrder.current = orderId;
    void run(async (signal) => {
      await postToEntry(id, orderId, "retry-preview", { attemptId }, signal);
      markUncertain(id, orderId, null);
    });
  }

  function reload() {
    if (view?.kind === "history") void run(readHistory);
    if (view?.kind === "batch")
      void run(async (signal) => {
        const current = await readBatch(
          view.id,
          signal,
          !batch ? view.selection : undefined,
        );
        if (current.entries.some((entry) => entry.status === "succeeded"))
          onChange();
      });
  }

  const counts = { ready: 0, succeeded: 0, skipped: 0, failed: 0, unknown: 0 };
  for (const entry of batch?.entries ?? []) counts[statusOf(entry)]++;
  const ready =
    batch?.entries.filter(
      (entry) => statusOf(entry) === "ready" && entry.retry !== true,
    ) ?? [];
  const title =
    view?.kind === "history"
      ? L("Verlauf der Stapellieferungen", "Delivery batch history")
      : dispatch
        ? L("Bestätigte Kommissionierungen buchen", "Book confirmed picks")
        : L("Lieferbare Mengen ausliefern", "Deliver available quantities");
  const created = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });

  return (
    <>
      <div className="flex min-w-0 flex-wrap gap-ods-8">
        {orderIds.length >= 2 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
            disabled={orderIds.length > SALES_DELIVERY_BATCH_LIMIT}
            onClick={previewSelected}
          >
            {L("Stapelvorschau öffnen", "Preview selected deliveries")}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          onClick={showHistory}
        >
          {L("Verlauf der Stapellieferungen", "Delivery batch history")}
        </Button>
        {orderIds.length > SALES_DELIVERY_BATCH_LIMIT && (
          <p className="self-center text-ods-label" role="status">
            {L("Wähle höchstens 25 Aufträge aus.", "Select up to 25 orders.")}
          </p>
        )}
      </div>
      {view && (
        <Modal title={title} onClose={finish} wide>
          <div
            className="work-stack min-w-0"
            data-testid="sales-delivery-batch"
          >
            {error && (
              <Alert kind="error">
                <div className="work-stack">
                  <p>{error}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={reload}
                    disabled={pending}
                  >
                    {L("Erneut laden", "Reload")}
                  </Button>
                </div>
              </Alert>
            )}
            {view.kind === "history" && (
              <>
                <h3 ref={heading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
                  {L("Gespeicherte Stapel", "Saved delivery batches")}
                </h3>
                {pending && !history && (
                  <Loading
                    label={L(
                      "Stapel werden geladen …",
                      "Loading delivery batches…",
                    )}
                  />
                )}
                {history?.length === 0 && (
                  <Empty
                    title={L(
                      "Noch keine Stapellieferungen.",
                      "No delivery batches yet.",
                    )}
                  />
                )}
                {!!history?.length && (
                  <ul className="work-stack min-w-0">
                    {history.map((item) => (
                      <li
                        key={item.id}
                        className="panel flex min-w-0 flex-wrap items-center justify-between gap-ods-8"
                      >
                        <div className="min-w-0">
                          <time dateTime={item.createdAt}>
                            {created.format(new Date(item.createdAt))}
                          </time>
                          <p className="text-ods-label">
                            {summarize(item.counts, L, locale)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                          disabled={pending}
                          data-testid="sales-delivery-batch-run"
                          data-batch-id={item.id}
                          onClick={() => showBatch(item.id)}
                        >
                          {L("Stapel öffnen", "Open batch")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {view.kind === "batch" && !batch && pending && (
              <Loading
                label={L(
                  "Lieferdaten werden geprüft …",
                  "Checking delivery details…",
                )}
              />
            )}
            {view.kind === "batch" && batch && (
              <>
                <h3 ref={heading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
                  {L("Lieferung je Auftrag", "Delivery by order")}
                </h3>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-ods-8">
                  <p className="text-ods-label" role="status">
                    {summarize(counts, L, locale)}
                  </p>
                  {!!ready.length && (
                    <Button
                      type="button"
                      disabled={pending}
                      className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                      onClick={() => book(ready)}
                    >
                      {L(
                        "Ausgewählte Lieferungen buchen",
                        "Book selected deliveries",
                      )}
                    </Button>
                  )}
                </div>
                {queuedId && (
                  <Loading
                    label={L(
                      "Lieferungen werden gebucht …",
                      "Booking deliveries…",
                    )}
                  />
                )}
                <ul
                  ref={batchList}
                  className="work-stack m-0 min-w-0 list-none p-0"
                >
                  {batch.entries.map((entry) => {
                    const status = statusOf(entry);
                    const preview =
                      status === "ready" ? entry.preview : undefined;
                    const reason =
                      status === "unknown"
                        ? L(
                            "Prüfe zuerst, ob der ursprüngliche Versuch gebucht wurde.",
                            "Check whether the original attempt booked a delivery.",
                          )
                        : entryReason(entry.code, L);
                    return (
                      <li
                        key={entry.orderId}
                        className="min-w-0"
                        data-testid="sales-delivery-batch-entry"
                        data-order-id={entry.orderId}
                        tabIndex={-1}
                      >
                        <FollowupReview
                          summary={
                            <>
                              <div className="flex min-w-0 flex-wrap items-center justify-between gap-ods-8">
                                <strong className="[overflow-wrap:anywhere]">
                                  {entry.reference ??
                                    entry.preview?.orderReference ??
                                    entry.orderId}
                                </strong>
                                <Badge tone={statusTone(status)}>
                                  {entry.queued
                                    ? L("Wird gebucht", "Booking")
                                    : statusText(status, L)}
                                </Badge>
                              </div>
                              {reason && <p className="text-ods-label">{reason}</p>}
                              {preview && (
                                <EntryPreviewMetrics
                                  preview={preview}
                                  L={L}
                                  locale={locale}
                                />
                              )}
                              {status === "succeeded" && entry.delivery && (
                                <div className="flex min-w-0 flex-wrap items-center gap-ods-8">
                                  <span className="text-ods-label [overflow-wrap:anywhere]">
                                    {entry.delivery.reference}
                                  </span>
                                  {!pending && (
                                    <Button
                                      asChild
                                      size="sm"
                                      variant="outline"
                                      className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                                    >
                                      <AppLink
                                        href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: "delivery", id: entry.delivery.id })}`}
                                      >
                                        {L(
                                          "Lieferschein öffnen",
                                          "Open delivery note",
                                        )}
                                      </AppLink>
                                    </Button>
                                  )}
                                </div>
                              )}
                              <div className="flex flex-wrap gap-ods-8 empty:hidden">
                                {status === "unknown" &&
                                  !entry.queued &&
                                  entry.attemptId &&
                                  entry.preview && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                                      disabled={pending}
                                      onClick={() => reconcile(entry)}
                                    >
                                      {L("Buchung klären", "Reconcile booking")}
                                    </Button>
                                  )}
                                {status === "failed" && entry.attemptId && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                                    disabled={pending}
                                    onClick={() => previewRetry(entry)}
                                  >
                                    {L("Wiederholung prüfen", "Preview retry")}
                                  </Button>
                                )}
                                {status === "ready" && entry.retry === true && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                                    disabled={pending}
                                    onClick={() => book([entry])}
                                  >
                                    {L(
                                      "Erneut verbindlich buchen",
                                      "Book retry",
                                    )}
                                  </Button>
                                )}
                              </div>
                            </>
                          }
                          detailsLabel={L(
                            `Lieferpositionen prüfen (${preview?.lines.length ?? 0})`,
                            `Review delivery positions (${preview?.lines.length ?? 0})`,
                          )}
                          details={
                            preview && (
                              <EntryPreviewPositions
                                preview={preview}
                                L={L}
                                locale={locale}
                              />
                            )
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

type EntryPreviewProps = {
  preview: NonNullable<SalesDeliveryBatchEntry["preview"]>;
  L: Localize;
  locale: string;
};

function EntryPreviewMetrics({ preview, L, locale }: EntryPreviewProps) {
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const destination = preview.destination;
  const line = preview.lines.length === 1 ? preview.lines[0] : undefined;
  return (
    <div data-testid="sales-delivery-batch-preview">
      <FollowupMetrics
        items={[
          {
            label: L("Lieferdatum", "Delivery date"),
            value: (
              <time dateTime={preview.deliveredOn}>
                {date.format(new Date(preview.deliveredOn))}
              </time>
            ),
          },
          ...(destination
            ? [
                {
                  label: L("Lieferart", "Delivery method"),
                  value:
                    {
                      delivery: L("Versand", "Shipping"),
                      pickup: L("Abholung", "Collection"),
                      service: L("Leistungsort", "Place of service"),
                    }[destination.kind] + ` · ${destination.country}`,
                },
              ]
            : []),
          ...(line
            ? [
                {
                  label: L("Jetzt liefern", "Deliver now"),
                  value: `${displaySalesQuantity(line.quantity, locale)} ${line.unit}`,
                },
                {
                  label: L("Offener Rest", "Remaining"),
                  value: `${displaySalesQuantity(line.remaining, locale)} ${line.unit}`,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

function EntryPreviewPositions({ preview, L, locale }: EntryPreviewProps) {
  return (
    <ul className="divide-y divide-border">
      {preview.lines.map((line) => (
        <li key={line.lineId} className="grid min-w-0 gap-ods-8 py-ods-8">
          <strong className="text-ods-label">{line.description}</strong>
          <FollowupMetrics
            items={[
              {
                label: L("Jetzt liefern", "Deliver now"),
                value: `${displaySalesQuantity(line.quantity, locale)} ${line.unit}`,
              },
              {
                label: L("Offener Rest", "Remaining"),
                value: `${displaySalesQuantity(line.remaining, locale)} ${line.unit}`,
              },
            ]}
          />
        </li>
      ))}
    </ul>
  );
}
