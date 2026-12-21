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
  type SalesDeliveryPreview,
  type SalesDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { useSearchParams } from "next/navigation";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";
import { DeliveryDetailsReadout, ShippingMethodChoice } from "./delivery-details";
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
  };
};
type Reviewed = {
  input: SalesDeliveryPreviewInput;
  preview: SalesDeliveryPreview;
};
const noAttempt = () => undefined;
type L = (de: string, en: string) => string;

function failureMessage(error: unknown, L: L) {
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
  if (
    [
      "DELIVERY_PREVIEW_CHANGED",
      "ORDER_VERSION_CONFLICT",
      "DELIVERY_STOCK_UNAVAILABLE",
      "QUANTITY_NOT_RESERVED",
    ].includes(code)
  )
    return L(
      "Bestand oder Auftrag haben sich geändert. Prüfe die aktualisierte Vorschau.",
      "Stock or the order changed. Review the refreshed preview.",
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
    "Die Lieferung konnte nicht bestätigt werden. Prüfe die aktuelle Vorschau.",
    "The delivery could not be confirmed. Review the current preview.",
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
  onChange,
}: {
  orderId: string;
  eligible: boolean;
  canWrite: boolean;
  blockedReason?: string;
  rememberOrder?: () => string;
  preparedDraft?: SalesDeliveryPreviewInput;
  table?: boolean;
  onChange: () => void;
}) {
  const { locale } = useWorkspace();
  const work = useSalesWork();
  const key = `order-delivery:${orderId}`;
  const attempt = useSyncExternalStore(
    work.subscribe,
    () => work.read<Attempt | undefined>(key, "attempt", undefined),
    noAttempt,
  );
  const [open, setOpen] = useState<{ draft?: SalesDeliveryPreviewInput }>();
  if (!canWrite || (!eligible && !attempt && !open && !blockedReason))
    return null;
  const disabled = Boolean(blockedReason && !attempt);
  const title = locale === "de" ? "Lieferung vorbereiten" : "Prepare delivery";
  const preparedTitle =
    locale === "de" ? "Lieferentwurf öffnen" : "Open prepared delivery draft";
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 sm:min-h-9"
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
        <p className="text-sm text-muted-foreground">{blockedReason}</p>
      )}
      {preparedDraft && !attempt && !disabled && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={() => setOpen({ draft: preparedDraft })}
        >
          {preparedTitle}
        </Button>
      )}
      {open && (
        <DeliveryAssistant
          key={`${orderId}:${open.draft ? "prepared" : "manual"}`}
          orderId={orderId}
          workKey={key}
          title={open.draft ? preparedTitle : title}
          preparedDraft={open.draft}
          useCurrentSelection={() => setOpen({})}
          close={() => setOpen(undefined)}
          onChange={onChange}
          rememberOrder={rememberOrder}
        />
      )}
    </>
  );
}

function DeliveryAssistant({
  orderId,
  workKey,
  title,
  preparedDraft,
  useCurrentSelection,
  close,
  onChange,
  rememberOrder,
}: {
  orderId: string;
  workKey: string;
  title: string;
  preparedDraft?: SalesDeliveryPreviewInput;
  useCurrentSelection: () => void;
  close: () => void;
  onChange: () => void;
  rememberOrder?: () => string;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const params = useSearchParams();
  const work = useSalesWork();
  const L: L = (de, en) => (locale === "de" ? de : en);
  const path = `${financePath(project.id)}/sales/orders/${orderId}/delivery-assistant`;
  const resource = useResource<SalesDeliveryAssistant>(path);
  const overview =
    resource.path === path && !resource.loading && resource.data
      ? {
          ...resource.data,
          lines: resource.data.lines.filter(
            (line) => !line.requiresServiceProof,
          ),
        }
      : null;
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
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (preparedDraft?.lines ?? []).map(({ lineId, quantity }) => [
        lineId,
        String(quantity),
      ]),
    ),
  );
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [lastSelection, setLastSelection] =
    useState<SalesDeliveryPreviewInput>();
  const [booked, setBooked] = useState<SalesDeliveryBooking>();
  const [orderVisit, setOrderVisit] = useState<string>();
  const visit = orderVisit ?? params.get(salesOrdersVisit);
  const resumeOrders = Boolean(orderVisit || params.get(salesOrdersResume) === "1");
  const bookedOrderPath = booked
    ? `${financePath(project.id)}/sales/records/order/${orderId}`
    : null;
  const bookedOrder = useResource<SalesRecord>(bookedOrderPath);
  const bookedLines =
    bookedOrderPath && bookedOrder.path === bookedOrderPath
      ? bookedOrder.data?.lines
      : undefined;
  const selectable = overview?.lines.some(({ recommended }) =>
    hasSalesQuantity(recommended),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const activeHeading = useRef<HTMLHeadingElement>(null);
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
    if (reviewed || booked) activeHeading.current?.focus();
  }, [reviewed, booked]);
  useEffect(() => {
    if (attempt?.status === "uncertain") pendingNotice.current?.focus();
  }, [attempt]);

  function finish() {
    if (busy) return;
    close();
    if (booked) onChange();
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !overview ||
      !selectable ||
      pending ||
      currentAttempt() ||
      preparedLinesChanged
    )
      return;

    const form = new FormData(event.currentTarget);
    const lines: SalesDeliveryPreviewInput["lines"] = [];
    for (const line of overview.lines) {
      const typed = advanced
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

    const input = salesDeliveryPreviewInput.safeParse({
      deliveredOn: form.get("deliveredOn") || overview.deliveredOn,
      destination: advanced
        ? destinationFromForm(form)
        : (overview.destination ?? undefined),
      transport: advanced ? saleTransportFromForm(form) : undefined,
      shippingMethodId: String(form.get("shippingMethodId") ?? "") || null,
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
    setLastSelection(input.data);
    setPending(true);
    setError(undefined);
    try {
      const preview = salesDeliveryPreviewView.parse(
        await api<unknown>(`${path}/preview`, {
          method: "POST",
          body: JSON.stringify(input.data),
          signal: AbortSignal.timeout(20_000),
        }),
      );
      if (preview.orderId !== orderId) throw new Error("Unexpected preview");
      setReviewed({ input: input.data, preview });
    } catch (error) {
      setError(failureMessage(error, L));
    } finally {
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
      setBooked(response);
      setOrderVisit(rememberOrder?.());
      setReviewed(undefined);
      setAttempt(undefined);
    } catch (failure) {
      if (
        !(failure instanceof ApiError) ||
        failure.status >= 500 ||
        (previous?.status === "uncertain" &&
          [401, 403, 404].includes(failure.status))
      ) {
        setAttempt({ status: "uncertain", data });
        if (failure instanceof ApiError && failure.status < 500)
          setError(failureMessage(failure, L));
      } else {
        setAttempt(undefined);
        setReviewed(undefined);
        setError(failureMessage(failure, L));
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
        {booked ? (
          <section className="work-stack">
            <h3 className="font-semibold" tabIndex={-1} ref={activeHeading}>
              {L("Lieferung gebucht", "Delivery booked")}
            </h3>
            <p className="[overflow-wrap:anywhere]">{booked.reference}</p>
            {bookedLines ? (
              <BookedDeliveryQuantities
                lines={bookedLines}
                receipt={booked.lines}
                locale={locale}
                L={L}
              />
            ) : bookedOrder.errorPath === bookedOrderPath && bookedOrder.error ? (
              <Alert>
                {L(
                  "Offene Mengen konnten nicht geladen werden. Öffne den Auftrag zur Prüfung.",
                  "Outstanding quantities could not be loaded. Open the order to check.",
                )}
              </Alert>
            ) : (
              <Loading />
            )}
            <AppLink
              href={`${hrefOf("sales-record")}?${new URLSearchParams({
                kind: "delivery",
                id: booked.id,
                ...(resumeOrders && { [salesOrdersResume]: "1" }),
                ...(visit && { [salesOrdersVisit]: visit }),
              })}`}
              onNavigate={finish}
            >
              {L("Lieferschein öffnen", "Open delivery note")}
            </AppLink>
          </section>
        ) : attempt ? (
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
        ) : reviewed ? (
          <section
            className="work-stack min-w-0"
            data-testid="sales-delivery-preview"
          >
            <h3 className="font-semibold" tabIndex={-1} ref={activeHeading}>
              {L("Lieferungsvorschau", "Delivery preview")}
            </h3>
            <DeliveryReview
              lines={reviewed.preview.lines}
              orderReference={reviewed.preview.orderReference}
              orderRevision={reviewed.preview.orderRevision}
              deliveredOn={reviewed.preview.deliveredOn}
              destination={reviewed.preview.destination}
              transport={reviewed.input.transport}
              locale={locale}
              L={L}
            />
            {reviewed.preview.shippingMethod && (
              <DeliveryDetailsReadout
                details={{
                  deliveryTerms: null,
                  dispatchInstructions: null,
                  shippingMethod: reviewed.preview.shippingMethod,
                }}
                L={L}
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewed(undefined)}
              >
                {L("Auswahl bearbeiten", "Edit selection")}
              </Button>
              <Button
                type="button"
                onClick={() =>
                  void book({
                    ...reviewed.input,
                    externalKey: crypto.randomUUID(),
                    approvalHash: reviewed.preview.approvalHash,
                    confirmed: true,
                  })
                }
              >
                {L("Lieferung verbindlich buchen", "Book delivery")}
              </Button>
            </div>
          </section>
        ) : null}
        {overview ? (
          <form
            className={
              reviewed || attempt || booked ? "hidden" : "work-stack min-w-0"
            }
            onSubmit={review}
          >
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
                        "Prüfe die vorbereiteten Angaben vor der Buchung mit einer aktuellen Vorschau.",
                        "Review the prepared details with a current preview before booking.",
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
                    locale={locale}
                    L={L}
                  />
                )}
                {project && <ShippingMethodChoice
                  key={overview.shippingMethod?.id ?? "none"}
                  projectId={project.id}
                  method={overview.shippingMethod}
                  defaultId={lastSelection?.shippingMethodId}
                  L={L}
                />}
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
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={advanced}
                      onChange={(event) =>
                        setAdvanced(event.currentTarget.checked)
                      }
                    />
                    {L(
                      "Mengen und Lieferdetails auswählen",
                      "Choose quantities and delivery details",
                    )}
                  </label>
                )}
                {advanced && (
                  <>
                    <DeliveryQuantities
                      lines={overview.lines}
                      locale={locale}
                      L={L}
                      edit={(lineId, text) =>
                        setValues((current) => ({ ...current, [lineId]: text }))
                      }
                      values={values}
                      defaultToZero={Boolean(preparedDraft)}
                    />
                    <DestinationFields
                      L={L}
                      initial={
                        lastSelection?.destination ??
                        (preparedDraft
                          ? preparedDraft.destination
                          : overview.destination)
                      }
                    />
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
                    {overview.lines.some((line) => line.physical && line.available === null)
                      ? L("Der Lagerbestand ist nicht einsehbar. Das Lager muss die Verfügbarkeit prüfen.", "Stock is unavailable. The warehouse must check availability.")
                      : L("Keine Menge lieferbar. Prüfe Bestand und Reservierungen im Auftrag.", "No quantity can be delivered. Check stock and reservations on the order.")}
                  </Alert>
                )}
                <Button type="submit" disabled={pending || !selectable}>
                  {L("Lieferung prüfen", "Preview delivery")}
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
          </form>
        ) : (
          !reviewed &&
          !attempt &&
          !booked &&
          (resource.error ? (
            <Alert kind="error">{failureMessage(resource.error, L)}</Alert>
          ) : (
            <Loading />
          ))
        )}
      </div>
    </Modal>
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
  const bookedById = new Map(receipt.map(({ lineId, quantity }) => [lineId, quantity]));
  return (
    <ul className="work-stack" data-testid="sales-booked-delivery-quantities">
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
          <li key={line.id} className="panel work-stack min-w-0">
            <strong>{line.description}</strong>
            <FollowupMetrics
              items={[
                ...(booked === undefined
                  ? []
                  : [{ label: L("Gebucht", "Booked"), value: amount(booked) }]),
                ...(line.outstanding === undefined
                  ? []
                  : [{
                      label: L("Aktuell offen", "Currently outstanding"),
                      value: amount(line.outstanding),
                    }]),
              ]}
            />
          </li>
        );
      })}
    </ul>
  );
}

type DisplayLine = SalesDeliveryAssistant["lines"][number] & {
  quantity?: SalesQuantity;
  remaining?: SalesQuantity;
  additionalReservation?: SalesQuantity;
};

function DeliveryReview({
  lines,
  orderReference,
  orderRevision,
  deliveredOn,
  destination,
  transport,
  locale,
  L,
}: {
  lines: DisplayLine[];
  orderReference?: string;
  orderRevision?: number;
  deliveredOn?: string;
  destination?: SalesDeliveryAssistant["destination"];
  transport?: SalesDeliveryPreviewInput["transport"];
  locale: string;
  L: L;
}) {
  const single = lines.length === 1 ? lines[0] : undefined;
  const amount = (quantity: SalesQuantity) =>
    [displaySalesQuantity(quantity, locale), single?.unit]
      .filter(Boolean)
      .join(" ");
  const method =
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
          {orderReference && (
            <strong>
              {orderReference}
              {orderRevision !== undefined &&
                ` · ${L("Auftragsrevision", "Order revision")} ${orderRevision}`}
            </strong>
          )}
          {single && <p>{single.description}</p>}
          <FollowupMetrics
            items={[
              ...(deliveredOn
                ? [
                    {
                      label: L("Lieferdatum", "Delivery date"),
                      value: <time dateTime={deliveredOn}>{deliveredOn}</time>,
                    },
                  ]
                : []),
              ...(method && destination
                ? [
                    {
                      label: L("Lieferziel", "Destination"),
                      value: `${method} · ${destination.country}`,
                    },
                  ]
                : []),
              ...(transport
                ? [
                    {
                      label: L("Transport", "Transport"),
                      value: `${transport.carrier} / ${transport.service}`,
                    },
                  ]
                : []),
              ...(single
                ? [
                    {
                      label: L("Jetzt liefern", "Deliver now"),
                      value: amount(single.quantity ?? single.recommended),
                    },
                    ...(single.remaining !== undefined
                      ? [
                          {
                            label: L("Bleibt offen", "Remains open"),
                            value: amount(single.remaining),
                          },
                        ]
                      : single.available !== null
                        ? [
                            {
                              label: L(
                                "Zusätzlich verfügbar",
                                "Available to add",
                              ),
                              value: amount(single.available),
                            },
                          ]
                        : []),
                  ]
                : [
                    {
                      label: L("Positionen", "Positions"),
                      value: lines.length,
                    },
                  ]),
            ]}
          />
        </>
      }
      detailsLabel={L(
        "Bestand und Lieferpositionen prüfen",
        "Review stock and delivery positions",
      )}
      details={<DeliveryQuantities lines={lines} locale={locale} L={L} />}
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
}: {
  lines: DisplayLine[];
  locale: string;
  L: L;
  edit?: (id: string, value: string) => void;
  values?: Record<string, string>;
  defaultToZero?: boolean;
}) {
  return (
    <ul className="work-stack min-w-0">
      {lines.map((line) => {
        const display = (amount: SalesQuantity) =>
          [displaySalesQuantity(amount, locale), line.unit]
            .filter(Boolean)
            .join(" ");
        return (
          <li
            key={line.lineId}
            className="panel work-stack min-w-0"
            data-testid="sales-delivery-line"
          >
            <strong className="[overflow-wrap:anywhere]">
              {line.description}
            </strong>
            <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm sm:grid-cols-3 [&>div]:min-w-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
              <div>
                <dt>{L("Offen", "Outstanding")}</dt>
                <dd>{display(line.outstanding)}</dd>
              </div>
              <div>
                <dt>{L("Reserviert", "Reserved")}</dt>
                <dd>{display(line.reserved)}</dd>
              </div>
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
              {!edit && (
                <div>
                  <dt>
                    {line.physical && line.quantity !== undefined
                      ? L("Bestandsabgang bei Buchung", "Stock issue on booking")
                      : L("Jetzt liefern", "Deliver now")}
                  </dt>
                  <dd>{display(line.quantity ?? line.recommended)}</dd>
                </div>
              )}
              {line.stockLocations && (
                <div>
                  <dt>{L("Lagerorte", "Stock locations")}</dt>
                  <dd>{line.stockLocations.join(", ")}</dd>
                </div>
              )}
              {line.additionalReservation !== undefined &&
                hasSalesQuantity(line.additionalReservation) && (
                  <div>
                    <dt>
                      {L("Wird zusätzlich gebunden", "Additional reservation")}
                    </dt>
                    <dd>{display(line.additionalReservation)}</dd>
                  </div>
                )}
              {line.remaining !== undefined && (
                <div>
                  <dt>{L("Bleibt offen", "Remains open")}</dt>
                  <dd>{display(line.remaining)}</dd>
                </div>
              )}
            </dl>
            {edit && (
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
                    edit(line.lineId, event.currentTarget.value)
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
