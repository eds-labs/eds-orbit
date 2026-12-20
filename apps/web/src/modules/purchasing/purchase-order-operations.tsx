"use client";

import { useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import { useModuleAccess } from "@/platform/ui/module-access";
import type { paths } from "@orbit/api-client";
import {
  issuePurchaseOrderInput,
  type CancelPurchaseOrder,
  type IssuePurchaseOrder,
  type PurchaseOrder,
  type PurchaseOrderPage,
} from "../../../../../packages/schemas/src/purchasing-orders";
import {
  isoWeekdayForDate,
  type StockPurchaseOrderReleasePreview,
} from "../../../../../packages/schemas/src/purchasing-delivery-days";
import {
  createPurchaseReceipt,
  purchaseReceiptQuantity,
  type purchaseReceipt,
  type purchaseReceiptPage,
  type purchaseReceiptPositions,
} from "../../../../../packages/schemas/src/purchasing-receipts";
import {
  PurchaseOrderAgreementFields,
  PurchaseOrderAmountFields,
  PurchaseOrderDeliveryDaysFields,
} from "./purchase-order-record";
import { PurchaseReplacementHistory } from "./purchase-replacement-actions";
import {
  SupplierReturnAction,
  SupplierReturnHistory,
} from "./purchase-supplier-returns";
import { label, purchasingError, useScopedResource } from "./requests";
import orderStyles from "./purchase-order-workspace.module.css";
import styles from "./supplier-workspace.module.css";

type WarehouseCatalog = paths["/api/projects/{projectId}/inventory/warehouses"]["get"]["responses"][200]["content"]["application/json"];
type OrderLine = PurchaseOrder["lines"][number];
type Receipt = z.output<typeof purchaseReceipt>;
type ReceiptPage = z.output<typeof purchaseReceiptPage>;
type ReceiptInput = z.output<typeof createPurchaseReceipt>;
type Positions = z.output<typeof purchaseReceiptPositions>;
type PendingChange = (pending: boolean) => void;

function uncertain(error: unknown) {
  return !(error instanceof ApiError) || !error.status || error.status >= 500;
}

export function PurchaseOrderOperations({
  draftId,
  planningWarehouseId,
  onPending,
}: {
  draftId: string;
  planningWarehouseId?: string | null;
  onPending: PendingChange;
}) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const purchasing = useModuleAccess("purchasing");
  const inventory = useModuleAccess("inventory");
  const base = `/projects/${project.id}/purchasing`;
  const orders = useScopedResource<PurchaseOrderPage>(
    `${base}/orders?draftId=${encodeURIComponent(draftId)}`,
  );
  const [approved, setApproved] = useState<PurchaseOrder | null>(null);
  const orderId = approved?.id ?? orders.data?.items[0]?.id;
  const path = orderId ? `${base}/orders/${orderId}` : null;
  const order = useScopedResource<PurchaseOrder>(path);

  const visibleOrder = order.data ?? approved;
  const warehouseCatalog = useScopedResource<WarehouseCatalog>(
    inventory.write && planningWarehouseId && !visibleOrder
      ? `/projects/${project.id}/inventory/warehouses`
      : null,
  );
  const warehouseName = warehouseCatalog.data?.warehouses.find(({ id }) => id === planningWarehouseId)?.name;

  return (
    <section
      className={styles.stack}
      aria-label={L("Bestellung", "Purchase order")}
    >
      {planningWarehouseId && !visibleOrder && <p>{L("Ziellager", "Destination warehouse")} · {warehouseName ?? planningWarehouseId}</p>}
      {visibleOrder && path ? (
        <IssuedOrder
          key={visibleOrder.id}
          initialOrder={visibleOrder}
          path={path}
          canReceive={purchasing.write && inventory.write}
          canCancel={purchasing.owner}
          canReturn={purchasing.owner && inventory.write}
          onPending={onPending}
        />
      ) : orders.data && !orderId && purchasing.owner ? (
        <ApproveOrder
          key={draftId}
          path={`${base}/order-drafts/${draftId}`}
          planningWarehouseId={planningWarehouseId}
          onApproved={setApproved}
          refresh={orders.refresh}
          onPending={onPending}
        />
      ) : null}
      {(orders.loading || order.loading) && (
        <Loading label={L("Lädt …", "Loading…")} />
      )}
      {(orders.error || order.error) && (
        <div className={styles.stack}>
          <Alert kind="error">
            {purchasingError(order.error ?? orders.error, locale)}
          </Alert>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={orderId ? order.refresh : orders.refresh}
            >
              {L("Bestellung neu laden", "Reload order")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function ApproveOrder({
  path,
  planningWarehouseId,
  onApproved,
  refresh,
  onPending,
}: {
  path: string;
  planningWarehouseId?: string | null;
  onApproved: (order: PurchaseOrder) => void;
  refresh: () => void;
  onPending: PendingChange;
}) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const inventory = useModuleAccess("inventory");
  const warehouseCatalog = useScopedResource<WarehouseCatalog>(
    inventory.write && !planningWarehouseId ? `/projects/${project.id}/inventory/warehouses` : null,
  );
  const destinationChoices = warehouseCatalog.data?.warehouses.filter(({ type, active }) => type === "standard" && active) ?? [];
  const [attempt, setAttempt] = useState<IssuePurchaseOrder | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const initialTerms = useScopedResource<StockPurchaseOrderReleasePreview>(
    `${path}/issue-amounts`,
  );
  const [updatedTerms, setUpdatedTerms] =
    useState<StockPurchaseOrderReleasePreview | null>(null);
  const [termsChanged, setTermsChanged] = useState(false);
  const [reloadingTerms, setReloadingTerms] = useState(false);
  const [promisedDeliveryOn, setPromisedDeliveryOn] = useState("");
  const [confirmedSupplierVersion, setConfirmedSupplierVersion] = useState<
    number | null
  >(null);
  const [selectedAgreement, setSelectedAgreement] = useState<string | null>(
    null,
  );
  const terms = updatedTerms ?? initialTerms.data;
  const agreement = terms?.agreement;
  const agreementReview = agreement
    ? `${agreement.revisionId}:${agreement.supplierVersion}`
    : null;
  const agreementConfirmed = Boolean(
    agreementReview && selectedAgreement === agreementReview,
  );
  const deliveryDate =
    issuePurchaseOrderInput.shape.promisedDeliveryOn.safeParse(
      promisedDeliveryOn || undefined,
    );
  const weekdays = terms?.deliveryWeekdays;
  const deliveryDaysId = useId();
  const outsideSchedule = Boolean(
    weekdays &&
    deliveryDate.success &&
    deliveryDate.data &&
    !weekdays.includes(isoWeekdayForDate(deliveryDate.data)),
  );
  const exceptionConfirmed =
    outsideSchedule && confirmedSupplierVersion === terms?.supplierVersion;
  const canApprove =
    terms?.state === "ready" &&
    !termsChanged &&
    !reloadingTerms &&
    deliveryDate.success &&
    (!outsideSchedule || exceptionConfirmed);
  const termsState = termsChanged ? null : terms?.state;
  const termsWarning =
    termsState &&
    {
      ready: null,
      minimum_blocked: L(
        "Der Warenwert liegt unter dem Mindestbestellwert des Lieferanten.",
        "The goods subtotal is below the supplier’s minimum order value.",
      ),
      currency_mismatch: L(
        "Die Währung der Bestellung muss mit der Währung des Mindestbestellwerts übereinstimmen.",
        "The order and the supplier’s minimum order value must use the same currency.",
      ),
      freight_currency_mismatch: L(
        "Die Währung der Bestellung muss mit der Währung der Frachtkondition übereinstimmen.",
        "The order and the supplier’s freight must use the same currency.",
      ),
    }[termsState];
  const fields = [
    { name: "name", label: L("Empfänger", "Recipient"), maxLength: 250 },
    { name: "street", label: L("Straße", "Street"), maxLength: 250 },
    {
      name: "postalCode",
      label: L("Postleitzahl", "Postal code"),
      maxLength: 250,
    },
    { name: "city", label: L("Ort", "City"), maxLength: 250 },
    { name: "country", label: L("Ländercode", "Country code"), maxLength: 2 },
  ];

  async function reloadTerms() {
    if (pending || reloadingTerms) return;
    setReloadingTerms(true);
    setConfirmedSupplierVersion(null);
    setSelectedAgreement(null);
    onPending(true);
    setError("");
    try {
      setUpdatedTerms(
        await api<StockPurchaseOrderReleasePreview>(`${path}/issue-amounts`),
      );
      setTermsChanged(false);
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      setReloadingTerms(false);
      onPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (!attempt && (!canApprove || !terms))) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    const input =
      attempt ??
      (terms && {
        requestId: crypto.randomUUID(),
        expectedSupplierVersion: terms.supplierVersion,
        shipTo: {
          name: value("name"),
          street: value("street"),
          postalCode: value("postalCode"),
          city: value("city"),
          country: value("country").toUpperCase(),
        },
        promisedDeliveryOn: deliveryDate.data,
        ...(!planningWarehouseId && value("planningWarehouseId") && { planningWarehouseId: value("planningWarehouseId") }),
        ...(exceptionConfirmed && { confirmOffSchedule: true as const }),
        ...(agreementConfirmed &&
          agreement && {
            agreementRevisionId: agreement.revisionId,
          }),
      });
    if (!input) return;
    setPending(true);
    onPending(true);
    setError("");
    try {
      onApproved(await post<PurchaseOrder>(`${path}/issue`, input));
    } catch (reason) {
      const retry = uncertain(reason);
      const code = reason instanceof ApiError ? reason.code : "";
      const staleTerms = [
        "PURCHASE_MINIMUM_VERSION_CONFLICT",
        "PURCHASE_MINIMUM_CURRENCY_MISMATCH",
        "PURCHASE_MINIMUM_ORDER_VALUE",
        "PURCHASE_FREIGHT_VERSION_CONFLICT",
        "PURCHASE_FREIGHT_CURRENCY_MISMATCH",
        "PURCHASE_DELIVERY_DAYS_VERSION_CONFLICT",
        "PURCHASE_SUPPLIER_AGREEMENT_CHANGED",
      ].includes(code);
      setAttempt(retry ? input : null);
      if (staleTerms) {
        setTermsChanged(true);
        setConfirmedSupplierVersion(null);
        setError(
          L(
            "Die Bestellkonditionen haben sich geändert. Lade sie neu und prüfe sie vor der Freigabe.",
            "The order terms have changed. Reload and review them before approving.",
          ),
        );
      } else if (retry) {
        setError(
          L(
            "Die Bestätigung steht aus. Wiederhole die Freigabe mit denselben Angaben.",
            "Confirmation is pending. Retry approval with the same details.",
          ),
        );
      } else if (code === "PURCHASE_DELIVERY_OUTSIDE_SCHEDULE") {
        setError(
          L(
            "Bestätige die Abweichung vom regulären Liefertag.",
            "Confirm the exception to the standard delivery days.",
          ),
        );
      } else if (code === "PURCHASE_DELIVERY_EXCEPTION_NOT_APPLICABLE") {
        setConfirmedSupplierVersion(null);
        setError(
          L(
            "Für den gewählten Liefertermin ist keine Ausnahme nötig.",
            "The selected delivery date does not require an exception.",
          ),
        );
      } else {
        setError(purchasingError(reason, locale));
      }
      if (code === "ORDER_DRAFT_ISSUED") refresh();
    } finally {
      setPending(false);
      onPending(false);
    }
  }

  return (
    <form
      className={styles.stack}
      onSubmit={submit}
      aria-label={L("Bestellfreigabe", "Order approval")}
    >
      <fieldset
        className={styles.formGrid}
        disabled={pending || Boolean(attempt)}
      >
        {!planningWarehouseId && destinationChoices.length > 0 && (
          <label className={styles.field}>
            {L("Ziellager für Disposition", "Planning destination warehouse")}
            <select className="input" name="planningWarehouseId" defaultValue="">
              <option value="">{L("Ohne Lagerzuordnung", "Unassigned warehouse")}</option>
              {destinationChoices.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
            </select>
          </label>
        )}
        {fields.map((field) => (
          <label key={field.name} className={styles.field}>
            {field.label}
            <Input
              required
              name={field.name}
              maxLength={field.maxLength}
              pattern={field.name === "country" ? "[A-Za-z]{2}" : undefined}
            />
          </label>
        ))}
        <label className={styles.field}>
          {L("Zugesagter Liefertermin", "Promised delivery date")}
          <Input
            name="promisedDeliveryOn"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            aria-describedby={
              weekdays && !termsChanged ? deliveryDaysId : undefined
            }
            value={promisedDeliveryOn}
            onChange={(event) => {
              setPromisedDeliveryOn(event.target.value);
              setConfirmedSupplierVersion(null);
            }}
          />
        </label>
      </fieldset>
      {weekdays && !termsChanged && (
        <dl
          id={deliveryDaysId}
          className={orderStyles.fields}
          aria-live="polite"
        >
          <PurchaseOrderDeliveryDaysFields
            deliveryWeekdays={weekdays}
            locale={locale}
          />
        </dl>
      )}
      {terms && outsideSchedule && !termsChanged && (
        <label className="switch-row switch-compact">
          <input
            type="checkbox"
            checked={exceptionConfirmed}
            disabled={pending || Boolean(attempt) || reloadingTerms}
            onChange={(event) =>
              setConfirmedSupplierVersion(
                event.target.checked ? terms.supplierVersion : null,
              )
            }
          />
          <span>
            {L(
              "Liefertermin außerhalb der regulären Liefertage bestätigen",
              "Confirm the delivery date outside the standard delivery days",
            )}
          </span>
        </label>
      )}
      {agreement && !termsChanged && (
        <>
          <dl className={orderStyles.fields}>
            <PurchaseOrderAgreementFields
              agreement={agreement}
              locale={locale}
            />
          </dl>
          <label className="switch-row switch-compact">
            <input
              type="checkbox"
              checked={agreementConfirmed}
              disabled={pending || Boolean(attempt) || reloadingTerms}
              onChange={(event) =>
                setSelectedAgreement(
                  event.target.checked ? agreementReview : null,
                )
              }
            />
            <span>
              {L(
                "Konditionsvereinbarung im Beleg festhalten",
                "Record the terms agreement on the order",
              )}
            </span>
          </label>
        </>
      )}
      {terms && !termsChanged && (
        <dl className={orderStyles.fields} aria-live="polite">
          <PurchaseOrderAmountFields
            amounts={terms.amounts}
            currency={terms.currency}
            locale={locale}
            showTotal={terms.state === "ready"}
          />
        </dl>
      )}
      {(initialTerms.loading || reloadingTerms) && (
        <Loading
          label={L(
            "Bestellkonditionen werden geladen …",
            "Loading order terms…",
          )}
        />
      )}
      {termsWarning && <Alert kind="warning">{termsWarning}</Alert>}
      {!updatedTerms && initialTerms.error && !error && (
        <Alert kind="error">
          {purchasingError(initialTerms.error, locale)}
        </Alert>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      <div className={styles.actions}>
        {!attempt && (termsChanged || termsWarning || initialTerms.error) && (
          <Button
            type="button"
            variant="outline"
            disabled={pending || reloadingTerms}
            onClick={reloadTerms}
          >
            {L("Bestellkonditionen neu laden", "Reload order terms")}
          </Button>
        )}
        <Button type="submit" disabled={pending || (!attempt && !canApprove)}>
          {attempt
            ? L("Freigabe erneut prüfen", "Retry approval")
            : L("Bestellung freigeben", "Approve order")}
        </Button>
      </div>
    </form>
  );
}

function decimal(text: string, locale: string) {
  const amount = text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return locale === "de" ? amount.replace(".", ",") : amount;
}

function readRequestId(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
      ? id
      : null;
  } catch {
    return null;
  }
}

function persistRequestId(key: string, requestId: string | null) {
  try {
    if (requestId) sessionStorage.setItem(key, requestId);
    else sessionStorage.removeItem(key);
  } catch {
    // The mounted form can still retry with the same request ID.
  }
}

export function IssuedOrder({
  initialOrder,
  path,
  canReceive,
  canCancel,
  canReturn,
  onPending,
  onChanged,
}: {
  initialOrder: PurchaseOrder;
  path: string;
  canReceive: boolean;
  canCancel: boolean;
  canReturn: boolean;
  onPending: PendingChange;
  onChanged?: () => void;
}) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const [current, setCurrent] = useState<PurchaseOrder | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const order = current ?? initialOrder;
  const inventory = useModuleAccess("inventory");
  const warehouseCatalog = useScopedResource<WarehouseCatalog>(
    inventory.write && order.planningWarehouseId ? `/projects/${project.id}/inventory/warehouses` : null,
  );
  const warehouseName = warehouseCatalog.data?.warehouses.find(({ id }) => id === order.planningWarehouseId)?.name;
  const setPending = (pending: boolean) => {
    setBusy(pending);
    onPending(pending);
  };
  const [page, setPage] = useState(1);
  const [returnRevision, setReturnRevision] = useState(0);
  const [replacementRevision, setReplacementRevision] = useState(0);
  const history = useScopedResource<ReceiptPage>(
    `${path}/receipts?page=${page}`,
  );
  const status = {
    open: L("Offen", "Open"),
    partial: L("Teilweise erhalten", "Partially received"),
    completed: L("Vollständig erhalten", "Completed"),
    cancelled: L("Storniert", "Cancelled"),
  }[order.status];
  const orderLines = new Map(order.lines.map((line) => [line.id, line]));

  async function refreshOrder() {
    setRefreshing(true);
    setRefreshError("");
    try {
      setCurrent(await api<PurchaseOrder>(path));
    } catch (reason) {
      setRefreshError(purchasingError(reason, locale));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.sourceRow}>
        <strong>
          {L("Bestellung", "Order")} {order.number}
        </strong>
        <span role="status">{status}</span>
        {order.cancellation && (
          <span>
            <time dateTime={order.cancellation.cancelledAt}>
              {new Date(order.cancellation.cancelledAt).toLocaleDateString(
                locale,
              )}
            </time>
            {" · "}
            {order.cancellation.reason}
          </span>
        )}
        {order.promisedDeliveryOn && (
          <span>
            {L("Zugesagt", "Promised")} {order.promisedDeliveryOn}
          </span>
        )}
        {order.planningWarehouseId && (
          <span>{L("Ziellager", "Destination warehouse")} · {warehouseName ?? order.planningWarehouseId}</span>
        )}
      </div>
      {(order.commercialAmounts ||
        order.deliverySchedule ||
        order.agreement) && (
        <dl className={orderStyles.fields}>
          {order.agreement && (
            <PurchaseOrderAgreementFields
              agreement={order.agreement}
              locale={locale}
            />
          )}
          {order.deliverySchedule && (
            <PurchaseOrderDeliveryDaysFields
              deliveryWeekdays={order.deliverySchedule.deliveryWeekdays}
              exceptionAccepted={order.deliverySchedule.exceptionAccepted}
              locale={locale}
            />
          )}
          {order.commercialAmounts && (
            <PurchaseOrderAmountFields
              amounts={order.commercialAmounts}
              currency={order.currency}
              locale={locale}
            />
          )}
        </dl>
      )}
      <ul className={styles.sourceList}>
        {order.lines.map((line) => (
          <li className={styles.sourceRow} key={line.id}>
            <strong>{line.articleName}</strong>
            <span>
              {L("Bestellt", "Ordered")} {decimal(line.quantity, locale)}{" "}
              {line.price.unitCode}
            </span>
            <span>
              {L("Erhalten", "Received")}{" "}
              {decimal(line.receivedQuantity, locale)} {line.price.unitCode}
            </span>
            {line.cancelledBaseQuantity > 0 && (
              <span>
                {L("Storniert", "Cancelled")}{" "}
                {decimal(line.cancelledQuantity, locale)} {line.price.unitCode}
              </span>
            )}
            <span>
              {L("Restmenge", "Remaining")}{" "}
              {decimal(line.remainingQuantity, locale)} {line.price.unitCode}
            </span>
          </li>
        ))}
      </ul>
      {refreshError && (
        <div className={styles.stack}>
          <Alert kind="error">{refreshError}</Alert>
          <div>
            <Button type="button" variant="outline" onClick={refreshOrder}>
              {L("Restmengen neu laden", "Reload remaining quantities")}
            </Button>
          </div>
        </div>
      )}
      {canCancel && (order.status === "open" || order.status === "partial") && (
        <CancelOrderForm
          path={path}
          disabled={busy || refreshing || Boolean(refreshError)}
          onPending={setPending}
          onCancelled={(changed) => {
            setCurrent(changed);
            onChanged?.();
          }}
          onStale={refreshOrder}
        />
      )}
      {canReceive && (
        <ReceiptForm
          path={path}
          lines={order.lines}
          refreshing={busy || refreshing || Boolean(refreshError)}
          onPending={setPending}
          onReceipt={() => {
            refreshOrder();
            onChanged?.();
            history.refresh();
            setPage(1);
          }}
        />
      )}
      {history.error && (
        <Alert kind="error">{purchasingError(history.error, locale)}</Alert>
      )}
      {Boolean(history.data?.items.length) && (
        <details open>
          <summary>{L("Wareneingänge", "Goods receipts")}</summary>
          <ul className={styles.sourceList}>
            {history.data?.items.map((receipt) => (
              <li key={receipt.id} className={styles.sourceRow}>
                <time dateTime={receipt.receivedAt}>
                  {new Date(receipt.receivedAt).toLocaleString(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
                {receipt.lines.map((line) => {
                  const ordered = orderLines.get(line.orderLineId);
                  return (
                    <div className={styles.receiptLine} key={line.id}>
                      <span>
                        {ordered?.articleName} ·{" "}
                        {decimal(line.quantity, locale)}{" "}
                        {ordered?.price.unitCode}
                      </span>
                      {canReturn && ordered && (
                        <SupplierReturnAction
                          path={path}
                          receiptLineId={line.id}
                          line={ordered}
                          disabled={busy}
                          onPending={setPending}
                          onCommitted={() =>
                            setReturnRevision((value) => value + 1)
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
          {(history.data?.total ?? 0) > (history.data?.pageSize ?? 10) && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  !history.data ||
                  page * history.data.pageSize >= history.data.total
                }
                onClick={() => setPage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            </div>
          )}
        </details>
      )}
      <SupplierReturnHistory
        path={path}
        lines={orderLines}
        revision={returnRevision}
        canApproveReplacement={canCancel}
        disabled={busy}
        onPending={setPending}
        onApprovedReplacement={() =>
          setReplacementRevision((value) => value + 1)
        }
      />
      <PurchaseReplacementHistory
        path={path}
        orderLines={orderLines}
        canReceive={canReceive}
        disabled={busy}
        revision={replacementRevision}
        onPending={setPending}
      />
    </div>
  );
}

function CancelOrderForm({
  path,
  disabled,
  onPending,
  onCancelled,
  onStale,
}: {
  path: string;
  disabled: boolean;
  onPending: PendingChange;
  onCancelled: (order: PurchaseOrder) => void;
  onStale: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [attempt, setAttempt] = useState<CancelPurchaseOrder | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !reason.trim()) return;
    const input = attempt ?? {
      requestId: crypto.randomUUID(),
      reason: reason.trim(),
    };
    setError("");
    onPending(true);
    try {
      onCancelled(await post<PurchaseOrder>(`${path}/cancel`, input));
    } catch (problem) {
      const retry = uncertain(problem);
      setAttempt(retry ? input : null);
      setError(
        retry
          ? L(
              "Die Bestätigung steht aus. Wiederhole dieselbe Stornierung.",
              "Confirmation is pending. Retry the same cancellation.",
            )
          : purchasingError(problem, locale),
      );
      if (
        problem instanceof ApiError &&
        problem.code === "PURCHASE_ORDER_NOT_OPEN"
      )
        onStale();
    } finally {
      onPending(false);
    }
  }

  return (
    <details>
      <summary>{L("Storno", "Cancellation")}</summary>
      <form className={styles.stack} onSubmit={submit}>
        <p>
          {L(
            "Beim Storno werden alle aktuell offenen Restmengen geschlossen. Gebuchte Wareneingänge bleiben erhalten.",
            "Cancellation closes all current outstanding quantities. Posted goods receipts are retained.",
          )}
        </p>
        <label className={styles.field}>
          {L("Stornogrund", "Cancellation reason")}
          <Textarea
            required
            maxLength={500}
            rows={2}
            value={reason}
            readOnly={Boolean(attempt)}
            disabled={disabled}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <div>
          <Button
            type="submit"
            variant="destructive"
            disabled={disabled || !reason.trim()}
          >
            {attempt
              ? L("Storno erneut prüfen", "Retry cancellation")
              : L(
                  "Offene Restmengen stornieren",
                  "Cancel outstanding quantities",
                )}
          </Button>
        </div>
      </form>
    </details>
  );
}

function ReceiptForm({
  path,
  lines,
  refreshing,
  onPending,
  onReceipt,
}: {
  path: string;
  lines: OrderLine[];
  refreshing: boolean;
  onPending: PendingChange;
  onReceipt: () => void;
}) {
  const { identity, locale } = useWorkspace();
  const L = label(locale);
  const storageKey = `orbit.purchase-receipt:${identity.user.id}:${path}`;
  const [requestId, setRequestId] = useState(() => readRequestId(storageKey));
  const [lookupRequired, setLookupRequired] = useState(Boolean(requestId));
  const [attempt, setAttempt] = useState<ReceiptInput | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const available = lines.filter((line) => line.remainingBaseQuantity > 0);
  const eligible = attempt
    ? lines.filter((line) =>
        attempt.lines.some((item) => item.orderLineId === line.id),
      )
    : available;
  if (!eligible.length && !lookupRequired) return null;

  function markConfirmed() {
    persistRequestId(storageKey, null);
    setRequestId(null);
    setAttempt(null);
    setLookupRequired(false);
    setSaved(true);
    onReceipt();
  }

  async function recover() {
    if (pending || !requestId) return;
    setError("");
    setPending(true);
    onPending(true);
    try {
      await api<Receipt>(`${path}/receipts/${requestId}`);
      markConfirmed();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) {
        setLookupRequired(false);
        if (!eligible.length) {
          persistRequestId(storageKey, null);
          setRequestId(null);
        }
      } else setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
      onPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || refreshing || lookupRequired) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const entered = eligible
      .map(({ id }) => ({
        orderLineId: id,
        stockPositionId: String(data.get(`position-${id}`) ?? ""),
        quantity: String(data.get(`quantity-${id}`) ?? "")
          .trim()
          .replace(",", "."),
      }))
      .filter(({ quantity }) => quantity);
    const parsed = createPurchaseReceipt.safeParse(
      attempt ?? {
        requestId: requestId ?? crypto.randomUUID(),
        lines: entered,
      },
    );
    if (!parsed.success) {
      setError(
        L(
          "Gib für mindestens eine Position eine gültige Menge und einen Lagerplatz an.",
          "Enter a valid quantity and stock position for at least one line.",
        ),
      );
      return;
    }
    const input = parsed.data;
    setError("");
    setSaved(false);
    setPending(true);
    onPending(true);
    persistRequestId(storageKey, input.requestId);
    try {
      await post<Receipt>(`${path}/receipts`, input);
      form.reset();
      markConfirmed();
    } catch (reason) {
      const retry =
        uncertain(reason) ||
        Boolean(
          attempt &&
          reason instanceof ApiError &&
          [401, 403, 429].includes(reason.status),
        );
      const conflict =
        reason instanceof ApiError && reason.code === "RETRY_CONFLICT";
      if (retry || conflict) {
        setRequestId(input.requestId);
        setLookupRequired(conflict);
      } else {
        persistRequestId(storageKey, null);
        setRequestId(null);
        onReceipt();
      }
      setAttempt(retry && !conflict ? input : null);
      setError(
        retry
          ? L(
              "Die Bestätigung steht aus. Prüfe dieselbe Buchung erneut.",
              "Confirmation is pending. Retry the same receipt.",
            )
          : purchasingError(reason, locale),
      );
    } finally {
      setPending(false);
      onPending(false);
    }
  }

  if (lookupRequired) {
    return (
      <div className={styles.stack}>
        <Alert kind="warning">
          {L(
            "Eine Buchung wartet auf Bestätigung.",
            "A receipt is awaiting confirmation.",
          )}
        </Alert>
        {error && <Alert kind="error">{error}</Alert>}
        <div>
          <Button type="button" disabled={pending} onClick={recover}>
            {L("Buchungsstatus prüfen", "Check receipt status")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className={styles.stack}
      aria-label={L("Wareneingang", "Goods receipt")}
      onSubmit={submit}
    >
      <fieldset
        className={styles.stack}
        disabled={pending || Boolean(attempt) || refreshing}
      >
        {eligible.map((line) => (
          <ReceiptLineFields
            key={line.id}
            path={path}
            line={line}
            attempted={attempt?.lines.find(
              (entry) => entry.orderLineId === line.id,
            )}
          />
        ))}
      </fieldset>
      {requestId && !attempt && !pending && !error && (
        <Alert kind="info">
          {L(
            "Gib die Mengen der offenen Anfrage erneut ein.",
            "Re-enter the quantities for the pending request.",
          )}
        </Alert>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {saved && (
        <Alert kind="success">
          {L("Wareneingang gebucht.", "Goods receipt recorded.")}
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={pending || refreshing}>
          {attempt
            ? L("Buchung erneut prüfen", "Retry receipt")
            : L("Wareneingang buchen", "Record receipt")}
        </Button>
      </div>
    </form>
  );
}

function ReceiptLineFields({
  path,
  line,
  attempted,
}: {
  path: string;
  line: OrderLine;
  attempted?: ReceiptInput["lines"][number];
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const positions = useScopedResource<Positions>(
    `${path}/lines/${line.id}/positions`,
  );
  const choices = positions.data?.items ?? [];
  const name = `${line.position}. ${line.articleName}`;
  return (
    <div className={styles.formGrid}>
      <label className={styles.field}>
        {L("Lagerplatz", "Stock position")} · {name}
        <select
          className="input"
          name={`position-${line.id}`}
          defaultValue={attempted?.stockPositionId ?? ""}
          disabled={!choices.length}
        >
          <option value="">{L("Auswählen", "Select")}</option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.location}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        {L("Erhaltene Menge", "Received quantity")} · {name} (
        {line.price.unitCode})
        <Input
          name={`quantity-${line.id}`}
          type="text"
          inputMode="decimal"
          maxLength={19}
          disabled={!choices.length}
          defaultValue={attempted ? decimal(attempted.quantity, locale) : ""}
          onInput={(event) => {
            const field = event.currentTarget;
            const value = field.value.trim().replace(",", ".");
            field.setCustomValidity(
              !value || purchaseReceiptQuantity.safeParse(value).success
                ? ""
                : L(
                    "Gib eine positive Menge mit bis zu sechs Nachkommastellen ein.",
                    "Enter a positive quantity with up to six decimal places.",
                  ),
            );
          }}
        />
      </label>
      {positions.loading && (
        <Loading label={L("Lagerplätze laden …", "Loading stock positions…")} />
      )}
      {positions.error && (
        <Alert kind="error">{purchasingError(positions.error, locale)}</Alert>
      )}
      {positions.data && choices.length === 0 && (
        <Alert kind="warning">
          {L(
            "Für diesen Artikel ist kein passender Lagerplatz verfügbar.",
            "No compatible stock position is available for this item.",
          )}
        </Alert>
      )}
    </div>
  );
}
