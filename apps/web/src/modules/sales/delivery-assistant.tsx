"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  salesDeliveryBookingView,
  salesDeliveryPreviewInput,
  salesDeliveryPreviewView,
  type SalesDeliveryAssistant,
  type SalesDeliveryBooking,
  type SalesDeliveryPreviewInput,
  type SalesDispatchDeliveryAssistant,
} from "../../../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { useSearchParams } from "next/navigation";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";
import { ShippingMethodChoice } from "./delivery-details";
import { shippingReadinessReasonLabel } from "./order-shipping-readiness";
import { FollowupMetrics, FollowupReview } from "./followup-review";
import {
  DestinationFields,
  destinationFromForm,
  SaleTransportFields,
  saleTransportFromForm,
} from "./operation-fields";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  parsePositionQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import { useSalesWork } from "./work-tabs";

type Attempt = {
  status: "booking" | "uncertain";
  data: SalesDeliveryPreviewInput & {
    approvalHash: string;
    externalKey: string;
    confirmed: true;
    dispatchToken?: string;
  };
};
export type DeliveryReceipt = {
  booking: SalesDeliveryBooking;
  resumeOrders: boolean;
  visit: string | null;
};
const noAttempt = () => undefined;
type L = (de: string, en: string) => string;

const changedDeliveryCodes = [
  "DELIVERY_PREVIEW_CHANGED",
  "SHIPPING_READINESS_STALE",
  "ORDER_VERSION_CONFLICT",
  "DELIVERY_STOCK_UNAVAILABLE",
  "QUANTITY_NOT_RESERVED",
];

function failureMessage(error: unknown, L: L, dispatchLocale?: "de" | "en") {
  const code = error instanceof ApiError ? error.code : "";
  if (code === "SALES_CROSS_BORDER_DESTINATION_UNVERIFIED")
    return L(
      "Versandland oder Lieferland weicht vom Steuerfall des Auftrags ab.",
      "The dispatch or destination country differs from the order VAT route.",
    );
  if (
    [
      "FORBIDDEN",
      "MODULE_DISABLED",
      "SALES_DISABLED",
      "INVENTORY_DISABLED",
      "RESERVATION_POSITION_UNAVAILABLE",
      "MODULE_NOT_AVAILABLE",
      "MODULE_ENTITLEMENT_REQUIRED",
    ].includes(code)
  )
    return L(
      "Die Berechtigung oder das benötigte Modul fehlt.",
      "The necessary permission or module is unavailable.",
    );
  if (
    ["PRODUCT_OPERATION_BLOCKED", "PRODUCT_OPERATION_INCOMPLETE"].includes(code)
  )
    return L(
      "Produkt- oder Transportregeln verhindern die Buchung. Prüfe die Ziel- und Transportangaben.",
      "Product or transport rules prevent booking. Review the destination and transport details.",
    );
  if (changedDeliveryCodes.includes(code))
    return L(
      "Bestand oder Auftrag haben sich geändert. Prüfe die aktuelle Auswahl, bevor du erneut buchst.",
      "Stock or the order changed. Review the current selection before booking again.",
    );
  if (dispatchLocale) {
    const reason = shippingReadinessReasonLabel(code, dispatchLocale);
    if (reason) return reason;
  }
  if (code === "DISPATCH_SELECTION_INVALID")
    return L(
      "Die Auswahl überschreitet die versandbereite Menge. Prüfe die reservierten Positionen.",
      "The selection exceeds the ready quantity. Review the reserved positions.",
    );
  if (
    code === "ORDER_PICK_DELIVERY_MISMATCH" ||
    code === "ORDER_PICK_HEADER_LOCKED"
  )
    return L(
      "Für die laufende Kommissionierung gelten die bestätigten Mengen und Versanddaten.",
      "Use the confirmed quantities and shipping details for the active pick.",
    );
  if (code === "DELIVERY_QUANTITY_EXCEEDS_OUTSTANDING")
    return L(
      "Die Liefermenge überschreitet den offenen Rest.",
      "The delivery quantity exceeds the outstanding amount.",
    );
  if (code === "SALES_SERVICE_PROOF_REQUIRED")
    return L(
      "Erfasse für diese Position einen Leistungsnachweis.",
      "Record a service proof for this position.",
    );
  if (code === "ORDER_DIRECT_FULFILLMENT")
    return L(
      "Für diesen Auftrag ist der Lieferantenversand vorgesehen. Öffne dessen Status im Auftrag.",
      "This order uses supplier fulfillment. Open its status from the order.",
    );
  if (code === "ORDER_PHYSICAL_DESTINATION_REQUIRED")
    return L(
      "Wähle für physische Positionen Versand oder Abholung.",
      "Choose shipping or collection for physical lines.",
    );
  if (code === "DELIVERY_ORDER_CLOSED")
    return L(
      "Der Auftrag hat keine offene Liefermenge mehr.",
      "The order no longer has an outstanding delivery quantity.",
    );
  if (code === "SALES_ADVANCE_HELD") {
    return L(
      "Die Anzahlung ist noch nicht ausreichend zugeordnet. Die Lieferung bleibt gesperrt.",
      "The assigned advance is still below the required amount. Delivery remains blocked.",
    );
  }
  if (code === "SALES_ADVANCE_REVISION_CHANGED") {
    return L(
      "Der Auftrag wurde geändert. Erneuere die Anzahlungsanforderung vor der Lieferung.",
      "The order changed. Renew the advance request before delivery.",
    );
  }
  if (code === "SALES_ADVANCE_UNAVAILABLE") {
    return L(
      "Der Vorkassestatus ist nicht verfügbar. Die Lieferung bleibt gesperrt.",
      "The advance payment status is unavailable. Delivery remains blocked.",
    );
  }
  if (code === "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE") {
    return L(
      "Dieser Lieferweg ist im Vorkasse-Testprofil gesperrt.",
      "This delivery route is blocked by the advance payment test profile.",
    );
  }
  if (
    [
      "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
      "SET_STOCK_QUANTITY_EXCEEDED",
    ].includes(code)
  )
    return L(
      "Die Menge muss in ganzen Bestandseinheiten oder Sets darstellbar sein.",
      "The quantity must convert to whole stock units or sets.",
    );
  return L(
    "Die Lieferung konnte nicht gebucht werden. Prüfe die Lieferangaben.",
    "The delivery could not be booked. Review the delivery details.",
  );
}

export function DeliveryAssistantAction({
  orderId,
  eligible,
  canWrite,
  blockedReason,
  rememberOrder,
  preparedDraft,
  table = false,
  dispatch = false,
  continuePick = false,
  onBooked,
  onChange,
}: {
  orderId: string;
  eligible: boolean;
  canWrite: boolean;
  blockedReason?: string;
  rememberOrder?: () => string;
  preparedDraft?: SalesDeliveryPreviewInput;
  table?: boolean;
  dispatch?: boolean;
  continuePick?: boolean;
  onBooked?: (receipt: DeliveryReceipt) => void;
  onChange: () => void;
}) {
  const { locale } = useWorkspace();
  const work = useSalesWork();
  const key = `${dispatch ? "dispatch-delivery" : "order-delivery"}:${orderId}`;
  const attempt = useSyncExternalStore(
    work.subscribe,
    () => work.read<Attempt | undefined>(key, "attempt", undefined),
    noAttempt,
  );
  const [open, setOpen] = useState<{ draft?: SalesDeliveryPreviewInput }>();
  if (!canWrite || (!eligible && !attempt && !open && !blockedReason))
    return null;
  const disabled = Boolean(blockedReason && !attempt);
  const title = continuePick
    ? locale === "de"
      ? "Kommissionierung fortsetzen"
      : "Continue picking"
    : locale === "de"
      ? "Lieferung vorbereiten"
      : "Prepare delivery";
  const preparedTitle =
    locale === "de" ? "Lieferentwurf öffnen" : "Open prepared delivery draft";
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
        disabled={disabled}
        onClick={() => setOpen({})}
      >
        {table
          ? locale === "de"
            ? "Lieferung für Auswahl vorbereiten"
            : "Prepare delivery for selected order"
          : title}
      </Button>
      {disabled && (
        <p className="text-ods-label text-ods-muted-text">{blockedReason}</p>
      )}
      {preparedDraft && !attempt && !disabled && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          onClick={() => setOpen({ draft: preparedDraft })}
        >
          {preparedTitle}
        </Button>
      )}
      {open && (
        <DeliveryAssistant
          key={`${orderId}:${open.draft ? "prepared" : "manual"}`}
          orderId={orderId}
          dispatch={dispatch}
          workKey={key}
          title={open.draft ? preparedTitle : title}
          preparedDraft={open.draft}
          useCurrentSelection={() => setOpen({})}
          close={() => setOpen(undefined)}
          onBooked={(receipt) => {
            if (onBooked) onBooked(receipt);
            else
              work.write<DeliveryReceipt | undefined>(
                key,
                "receipt",
                receipt,
                undefined,
              );
            setOpen(undefined);
            onChange();
          }}
          rememberOrder={rememberOrder}
        />
      )}
    </>
  );
}

function DeliveryAssistant({
  orderId,
  dispatch,
  workKey,
  title,
  preparedDraft,
  useCurrentSelection,
  close,
  onBooked,
  rememberOrder,
}: {
  orderId: string;
  dispatch: boolean;
  workKey: string;
  title: string;
  preparedDraft?: SalesDeliveryPreviewInput;
  useCurrentSelection: () => void;
  close: () => void;
  onBooked: (receipt: DeliveryReceipt) => void;
  rememberOrder?: () => string;
}) {
  const { project, locale } = useWorkspace();
  const params = useSearchParams();
  const work = useSalesWork();
  const L: L = (de, en) => (locale === "de" ? de : en);
  const endpoint = dispatch
    ? "dispatch-delivery-assistant"
    : "delivery-assistant";
  const path = `${financePath(project.id)}/sales/orders/${orderId}/${endpoint}`;
  const resource = useResource<
    SalesDeliveryAssistant | SalesDispatchDeliveryAssistant
  >(path);
  const overview =
    resource.path === path && !resource.loading && resource.data
      ? {
          ...resource.data,
          lines: resource.data.lines.filter(
            (line) => !line.requiresServiceProof,
          ),
        }
      : null;
  const dispatchContext =
    overview && "dispatchToken" in overview ? overview : null;
  const editDispatchQuantities = Boolean(
    dispatchContext?.partialDeliveryAllowed && !dispatchContext.activePick,
  );
  const currentAttempt = () =>
    work.read<Attempt | undefined>(workKey, "attempt", undefined);
  const attempt = useSyncExternalStore(
    work.subscribe,
    currentAttempt,
    noAttempt,
  );
  const setAttempt = (value: Attempt | undefined) =>
    work.write(workKey, "attempt", value, undefined);
  const [advanced, setAdvanced] = useState(Boolean(preparedDraft));
  const [methodOverride, setMethodOverride] = useState(
    preparedDraft?.shippingMethodId,
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (preparedDraft?.lines ?? []).map(({ lineId, quantity }) => [
        lineId,
        String(quantity),
      ]),
    ),
  );
  const [lastSelection, setLastSelection] =
    useState<SalesDeliveryPreviewInput>();
  const selectable = overview?.lines.some(({ recommended }) =>
    hasSalesQuantity(recommended),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const checking = useRef(false);
  const errorNotice = useRef<HTMLDivElement>(null);
  const pendingNotice = useRef<HTMLParagraphElement>(null);
  const busy = pending || attempt?.status === "booking";
  const preparedLinesChanged = Boolean(
    preparedDraft &&
    overview &&
    preparedDraft.lines.some(
      ({ lineId }) => !overview.lines.some((line) => line.lineId === lineId),
    ),
  );
  useEffect(() => {
    if (attempt?.status === "uncertain") pendingNotice.current?.focus();
  }, [attempt]);

  function finish() {
    if (!checking.current && currentAttempt()?.status !== "booking") close();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !overview ||
      (dispatch && !dispatchContext) ||
      !selectable ||
      checking.current ||
      currentAttempt() ||
      preparedLinesChanged
    )
      return;

    const form = new FormData(event.currentTarget);
    const lines: SalesDeliveryPreviewInput["lines"] = [];
    for (const line of overview.lines) {
      const typed =
        advanced && (!dispatch || (editDispatchQuantities && line.physical))
          ? (values[line.lineId] ??
            (preparedDraft ? "0" : String(line.recommended)))
          : String(line.recommended);
      if (!typed.trim() || /^0+(?:[.,]0+)?$/u.test(typed.trim())) continue;
      const quantity = parsePositionQuantity(typed);
      if (quantity === undefined) {
        setError(
          L(
            "Gib für jede gewählte Position eine gültige Menge ein.",
            "Enter a valid quantity for each selected line.",
          ),
        );
        return;
      }
      lines.push({ lineId: line.lineId, quantity });
    }

    const inheritedMethod = overview.shippingMethod?.id ?? null;
    const shippingMethodId =
      advanced && !dispatchContext?.activePick && methodOverride !== undefined
        ? methodOverride
        : inheritedMethod;
    const input = salesDeliveryPreviewInput.safeParse({
      deliveredOn: form.get("deliveredOn") || overview.deliveredOn,
      destination:
        advanced && !dispatch
          ? destinationFromForm(form)
          : (overview.destination ?? undefined),
      transport: advanced ? saleTransportFromForm(form) : undefined,
      shippingMethodId,
      lines,
    });
    if (!input.success) {
      setError(
        L(
          "Wähle mindestens eine Position und prüfe Datum, Ziel und Transportangaben.",
          "Choose at least one line and check the date, destination and transport details.",
        ),
      );
      return;
    }
    checking.current = true;
    setLastSelection(input.data);
    const selection = {
      ...input.data,
      ...(dispatchContext && { dispatchToken: dispatchContext.dispatchToken }),
    };
    setPending(true);
    setError(undefined);
    try {
      const preview = salesDeliveryPreviewView.parse(
        await api<unknown>(`${path}/preview`, {
          method: "POST",
          body: JSON.stringify(selection),
          signal: AbortSignal.timeout(20_000),
        }),
      );
      if (preview.orderId !== orderId) throw new Error("Unexpected preview");
      if (!currentAttempt())
        await book({
          ...selection,
          externalKey: crypto.randomUUID(),
          approvalHash: preview.approvalHash,
          confirmed: true,
        });
    } catch (failure) {
      setError(failureMessage(failure, L, dispatch ? locale : undefined));
      if (
        failure instanceof ApiError &&
        changedDeliveryCodes.includes(failure.code)
      )
        resource.refresh();
      requestAnimationFrame(() => errorNotice.current?.focus());
    } finally {
      checking.current = false;
      setPending(false);
    }
  }

  async function book(data: Attempt["data"]) {
    const previous = currentAttempt();
    if (previous?.status === "booking") return;
    setAttempt({ status: "booking", data });
    setError(undefined);
    try {
      const response = salesDeliveryBookingView.parse(
        await api<unknown>(`${path}/book`, {
          method: "POST",
          body: JSON.stringify(data),
          signal: AbortSignal.timeout(20_000),
        }),
      );
      if (response.orderId !== orderId) throw new Error("Unexpected delivery");
      const orderVisit = rememberOrder?.();
      setAttempt(undefined);
      onBooked({
        booking: response,
        visit: orderVisit ?? params.get(salesOrdersVisit),
        resumeOrders: Boolean(
          orderVisit || params.get(salesOrdersResume) === "1",
        ),
      });
    } catch (failure) {
      if (
        !(failure instanceof ApiError) ||
        failure.status >= 500 ||
        (previous?.status === "uncertain" &&
          [401, 403, 404].includes(failure.status))
      ) {
        setAttempt({ status: "uncertain", data });
        if (failure instanceof ApiError && failure.status < 500)
          setError(failureMessage(failure, L, dispatch ? locale : undefined));
      } else {
        setAttempt(undefined);
        setError(failureMessage(failure, L, dispatch ? locale : undefined));
        resource.refresh();
        requestAnimationFrame(() => errorNotice.current?.focus());
      }
    }
  }

  return (
    <Modal title={title} onClose={finish} wide>
      <div
        className="work-stack min-w-0"
        data-testid="sales-delivery-assistant"
      >
        {error && (
          <div ref={errorNotice} tabIndex={-1}>
            <Alert kind="error">{error}</Alert>
          </div>
        )}
        {attempt && (
          <Alert kind="warning">
            <div className="work-stack">
              <p ref={pendingNotice} tabIndex={-1} role="status">
                {attempt.status === "booking"
                  ? L("Die Lieferung wird gebucht …", "Booking delivery…")
                  : L(
                      "Das Ergebnis ist noch unklar. Dieselbe Anfrage prüft und bestätigt den bestehenden Vorgang.",
                      "The result is uncertain. Retrying the same request reconciles the original booking.",
                    )}
              </p>
              {attempt.status === "uncertain" && (
                <Button type="button" onClick={() => void book(attempt.data)}>
                  {L("Dieselbe Buchung erneut senden", "Retry same booking")}
                </Button>
              )}
            </div>
          </Alert>
        )}
        {overview ? (
          <form
            className={attempt ? "hidden" : "work-stack min-w-0"}
            onSubmit={submit}
          >
            <fieldset disabled={busy} className="work-stack min-w-0">
              <p className="[overflow-wrap:anywhere]">
                {overview.orderReference}
              </p>
              {preparedDraft && (
                <>
                  <p>
                    {preparedLinesChanged
                      ? L(
                          "Positionen des vorbereiteten Entwurfs haben sich geändert. Verwende die aktuelle Auswahl.",
                          "Lines in the prepared draft have changed. Use the current selection.",
                        )
                      : L(
                          "Prüfe die vorbereiteten Mengen und Lieferdetails vor der Buchung.",
                          "Review the prepared quantities and delivery details before booking.",
                        )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={useCurrentSelection}
                  >
                    {L(
                      "Aktuelle Lieferauswahl verwenden",
                      "Use current delivery selection",
                    )}
                  </Button>
                </>
              )}
              {overview.lines.length > 0 && !preparedLinesChanged ? (
                <>
                  {!advanced && (
                    <DeliveryReview
                      lines={overview.lines}
                      destination={overview.destination}
                      shippingMethod={overview.shippingMethod}
                      dispatch={dispatch}
                      locale={locale}
                      L={L}
                    />
                  )}
                  <label className="work-stack">
                    {L("Lieferdatum", "Delivery date")}
                    <Input
                      name="deliveredOn"
                      type="date"
                      defaultValue={
                        lastSelection?.deliveredOn ??
                        preparedDraft?.deliveredOn ??
                        overview.deliveredOn
                      }
                      required
                    />
                  </label>
                  {!preparedDraft && (
                    <label className="flex items-center gap-ods-8">
                      <input
                        type="checkbox"
                        checked={advanced}
                        onChange={(event) =>
                          setAdvanced(event.currentTarget.checked)
                        }
                      />
                      {dispatch && !editDispatchQuantities
                        ? L(
                            "Lieferdetails auswählen",
                            "Choose delivery details",
                          )
                        : L(
                            "Mengen und Lieferdetails auswählen",
                            "Choose quantities and delivery details",
                          )}
                    </label>
                  )}
                  {advanced && (
                    <>
                      {dispatchContext?.activePick ? (
                        <p>
                          {L("Versandart", "Shipping method")} ·{" "}
                          {overview.shippingMethod?.name}
                        </p>
                      ) : (
                        <ShippingMethodChoice
                          projectId={project.id}
                          method={overview.shippingMethod}
                          value={
                            methodOverride === undefined
                              ? (overview.shippingMethod?.id ?? "")
                              : (methodOverride ?? "")
                          }
                          onChange={(id) => setMethodOverride(id || null)}
                          L={L}
                        />
                      )}
                      <DeliveryQuantities
                        lines={overview.lines}
                        locale={locale}
                        L={L}
                        dispatch={dispatch}
                        edit={
                          !dispatch || editDispatchQuantities
                            ? (lineId, text) =>
                                setValues((current) => ({
                                  ...current,
                                  [lineId]: text,
                                }))
                            : undefined
                        }
                        values={values}
                        defaultToZero={Boolean(preparedDraft)}
                      />
                      {!dispatch && (
                        <DestinationFields
                          L={L}
                          initial={
                            lastSelection?.destination ??
                            (preparedDraft
                              ? preparedDraft.destination
                              : overview.destination)
                          }
                        />
                      )}
                      <SaleTransportFields
                        L={L}
                        initial={
                          lastSelection?.transport ?? preparedDraft?.transport
                        }
                      />
                    </>
                  )}
                  {!selectable && (
                    <Alert>
                      {overview.lines.some(
                        (line) => line.physical && line.available === null,
                      )
                        ? L(
                            "Der Lagerbestand ist nicht einsehbar. Das Lager muss die Verfügbarkeit prüfen.",
                            "Stock is unavailable. The warehouse must check availability.",
                          )
                        : L(
                            "Keine Menge lieferbar. Prüfe Bestand und Reservierungen im Auftrag.",
                            "No quantity can be delivered. Check stock and reservations on the order.",
                          )}
                    </Alert>
                  )}
                  {pending && !attempt && (
                    <p role="status">
                      {L("Lieferung wird geprüft …", "Checking delivery…")}
                    </p>
                  )}
                  <Button type="submit" disabled={busy || !selectable}>
                    {L("Lieferung verbindlich buchen", "Book delivery")}
                  </Button>
                </>
              ) : (
                !preparedLinesChanged && (
                  <Empty
                    title={L(
                      "Keine offene Liefermenge.",
                      "No outstanding quantity to deliver.",
                    )}
                  />
                )
              )}
            </fieldset>
          </form>
        ) : (
          !attempt &&
          (resource.error ? (
            <Alert kind="error">
              {failureMessage(resource.error, L, dispatch ? locale : undefined)}
            </Alert>
          ) : (
            <Loading />
          ))
        )}
      </div>
    </Modal>
  );
}

export function OrderDeliveryBookingResult({
  record,
}: {
  record: SalesRecord;
}) {
  const work = useSalesWork();
  const receipt = useSyncExternalStore(
    work.subscribe,
    () =>
      work.read<DeliveryReceipt | undefined>(
        `order-delivery:${record.id}`,
        "receipt",
        undefined,
      ),
    noAttempt,
  );
  return (
    receipt && <DeliveryBookingResult receipt={receipt} lines={record.lines} />
  );
}

export function DeliveryBookingResult({
  receipt,
  lines,
}: {
  receipt: DeliveryReceipt;
  lines?: SalesRecord["lines"];
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const L: L = (de, en) => (locale === "de" ? de : en);
  const { booking, visit, resumeOrders } = receipt;
  const query = new URLSearchParams({
    kind: "delivery",
    id: booking.id,
    ...(resumeOrders && { [salesOrdersResume]: "1" }),
    ...(visit && { [salesOrdersVisit]: visit }),
  });
  return (
    <section
      className="work-stack min-w-0"
      data-testid="sales-delivery-booking-result"
    >
      <Alert kind="success">
        <div className="flex flex-wrap items-baseline gap-x-ods-12 gap-y-ods-4">
          <strong>{L("Lieferung gebucht", "Delivery booked")}</strong>
          <span className="[overflow-wrap:anywhere]">{booking.reference}</span>
          <AppLink href={`${hrefOf("sales-record")}?${query}`}>
            {L("Lieferschein öffnen", "Open delivery note")}
          </AppLink>
        </div>
      </Alert>
      {lines && (
        <BookedDeliveryQuantities
          lines={lines}
          receipt={booking.lines}
          locale={locale}
          L={L}
        />
      )}
    </section>
  );
}

function BookedDeliveryQuantities({
  lines,
  receipt,
  locale,
  L,
}: {
  lines: SalesRecord["lines"];
  receipt: SalesDeliveryBooking["lines"];
  locale: string;
  L: L;
}) {
  const bookedById = new Map(
    receipt.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  return (
    <ul
      className="work-stack list-none p-0"
      role="list"
      data-testid="sales-booked-delivery-quantities"
    >
      {lines.map((line) => {
        const booked = line.id ? bookedById.get(line.id) : undefined;
        if (
          line.requiresServiceProof ||
          (booked === undefined && !hasSalesQuantity(line.outstanding))
        )
          return null;
        const amount = (quantity: SalesQuantity) =>
          [
            displaySalesQuantity(quantity, locale),
            line.unitSnapshot?.unitCode ?? line.unit,
          ]
            .filter(Boolean)
            .join(" ");
        return (
          <li
            key={line.id}
            className="work-stack min-w-0 rounded-ods-panel border border-ods-border-default bg-ods-panel p-ods-12"
          >
            <strong>{line.description}</strong>
            <FollowupMetrics
              items={[
                ...(booked === undefined
                  ? []
                  : [{ label: L("Gebucht", "Booked"), value: amount(booked) }]),
                ...(line.outstanding === undefined
                  ? []
                  : [
                      {
                        label: L("Aktuell offen", "Currently outstanding"),
                        value: amount(line.outstanding),
                      },
                    ]),
              ]}
            />
          </li>
        );
      })}
    </ul>
  );
}

function DeliveryReview({
  lines,
  destination,
  shippingMethod,
  dispatch,
  locale,
  L,
}: {
  lines: SalesDeliveryAssistant["lines"];
  dispatch: boolean;
  destination: SalesDeliveryAssistant["destination"];
  shippingMethod: SalesDeliveryAssistant["shippingMethod"];
  locale: string;
  L: L;
}) {
  const single = lines.length === 1 ? lines[0] : undefined;
  const destinationKind =
    destination &&
    {
      delivery: L("Versand", "Shipping"),
      pickup: L("Abholung", "Collection"),
      service: L("Leistungsort", "Place of service"),
    }[destination.kind];
  return (
    <FollowupReview
      summary={
        <>
          {single && <p>{single.description}</p>}
          <FollowupMetrics
            items={[
              ...(destinationKind && destination
                ? [
                    {
                      label: L("Lieferziel", "Destination"),
                      value: `${destinationKind} · ${destination.country}`,
                    },
                  ]
                : []),
              ...(shippingMethod
                ? [
                    {
                      label: L("Versandart", "Shipping method"),
                      value: shippingMethod.name,
                    },
                  ]
                : []),
              single
                ? {
                    label: L("Jetzt liefern", "Deliver now"),
                    value: [
                      displaySalesQuantity(single.recommended, locale),
                      single.unit,
                    ]
                      .filter(Boolean)
                      .join(" "),
                  }
                : { label: L("Positionen", "Positions"), value: lines.length },
            ]}
          />
        </>
      }
      detailsLabel={L(
        "Bestand und Lieferpositionen prüfen",
        "Review stock and delivery positions",
      )}
      initiallyExpanded={lines.length <= 3}
      details={
        <DeliveryQuantities
          lines={lines}
          locale={locale}
          L={L}
          dispatch={dispatch}
        />
      }
    />
  );
}

function DeliveryQuantities({
  lines,
  locale,
  L,
  edit,
  values,
  defaultToZero = false,
  dispatch = false,
}: {
  lines: SalesDeliveryAssistant["lines"];
  locale: string;
  L: L;
  edit?: (id: string, value: string) => void;
  values?: Record<string, string>;
  defaultToZero?: boolean;
  dispatch?: boolean;
}) {
  return (
    <ul className="work-stack min-w-0 list-none p-0" role="list">
      {lines.map((line) => {
        const editLine = !dispatch || line.physical ? edit : undefined;
        const display = (amount: SalesQuantity) =>
          [displaySalesQuantity(amount, locale), line.unit]
            .filter(Boolean)
            .join(" ");
        return (
          <li
            key={line.lineId}
            className="work-stack min-w-0 rounded-ods-panel border border-ods-border-default bg-ods-panel p-ods-12"
            data-testid="sales-delivery-line"
          >
            <strong className="[overflow-wrap:anywhere]">
              {line.description}
            </strong>
            <dl className="grid min-w-0 grid-cols-2 gap-ods-12 text-ods-label orbit-shipment-parcel-wide:grid-cols-3 [&>div]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-ods-muted-text">
              <div>
                <dt>{L("Offen", "Outstanding")}</dt>
                <dd>{display(line.outstanding)}</dd>
              </div>
              <div>
                <dt>{L("Reserviert", "Reserved")}</dt>
                <dd>{display(line.reserved)}</dd>
              </div>
              {!dispatch && (
                <div>
                  <dt>{L("Zusätzlich verfügbar", "Available to add")}</dt>
                  <dd>
                    {line.available === null
                      ? line.physical
                        ? L("Nicht verfügbar", "Unavailable")
                        : L("Nicht erforderlich", "Not required")
                      : display(line.available)}
                  </dd>
                </div>
              )}
              {!editLine && (
                <div>
                  <dt>{L("Jetzt liefern", "Deliver now")}</dt>
                  <dd>{display(line.recommended)}</dd>
                </div>
              )}
              {line.stockLocations && (
                <div>
                  <dt>{L("Lagerorte", "Stock locations")}</dt>
                  <dd>{line.stockLocations.join(", ")}</dd>
                </div>
              )}
            </dl>
            {editLine && (
              <label>
                {L("Jetzt liefern", "Deliver now")}
                <Input
                  inputMode="decimal"
                  maxLength={14}
                  value={
                    values?.[line.lineId] ??
                    (defaultToZero
                      ? "0"
                      : displaySalesQuantity(line.recommended, locale))
                  }
                  onChange={(event) =>
                    editLine(line.lineId, event.currentTarget.value)
                  }
                />
              </label>
            )}
          </li>
        );
      })}
    </ul>
  );
}
