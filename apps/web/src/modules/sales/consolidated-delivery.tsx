"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  CONSOLIDATED_DELIVERY_LIMIT,
  consolidatedDeliveryBookingInput,
  consolidatedDeliveryBookingView,
  consolidatedDeliveryOverviewView,
  consolidatedDeliveryPreviewInput,
  consolidatedDeliveryPreviewView,
  type ConsolidatedDeliveryBooking,
  type ConsolidatedDeliveryOverview,
  type ConsolidatedDeliveryPreview,
  type ConsolidatedDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-consolidated-delivery";
import type { SalesDeliveryAssistant } from "../../../../../packages/schemas/src/sales-delivery-assistant";
import { financePath } from "./api";
import { deliveryRecordHref } from "./delivery-record";
import { FollowupMetrics, FollowupReview } from "./followup-review";
import { SaleTransportFields, saleTransportFromForm } from "./operation-fields";
import {
  displaySalesQuantity,
  parsePositionQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import { useSalesWork } from "./work-tabs";

type Localize = (de: string, en: string) => string;
type Attempt = {
  status: "booking" | "uncertain";
  data: ConsolidatedDeliveryPreviewInput & {
    approvalHash: string;
    confirmed: true;
    externalKey: string;
  };
};
type Reviewed = {
  input: ConsolidatedDeliveryPreviewInput;
  preview: ConsolidatedDeliveryPreview;
};
type OverviewOrder = ConsolidatedDeliveryOverview["orders"][number];

const noAttempt = () => undefined;
const differences = {
  customer: ["Kunde", "Customer"],
  recipient: ["Empfänger", "Recipient"],
  address: ["Lieferadresse", "Delivery address"],
  destination: [
    "Erfüllungsart oder Zielland",
    "Fulfilment method or destination country",
  ],
  issuer: ["Aussteller", "Issuer"],
  currency: ["Währung", "Currency"],
  taxProfile: ["Steuerprofil", "Tax profile"],
  accountingProfile: ["Abrechnungsprofil", "Accounting profile"],
  paymentConditions: ["Zahlungsbedingungen", "Payment terms"],
  deliveryTerms: ["Lieferbedingungen", "Delivery terms"],
  deliveryDate: ["Liefertermin", "Delivery date"],
} as const;

function differenceLabel(reason: string, L: Localize) {
  const match = Object.keys(differences).find((key) => key === reason) as
    keyof typeof differences | undefined;
  if (!match)
    return L("Weitere Lieferanforderungen", "Other delivery requirements");
  const [de, en] = differences[match];
  return L(de, en);
}

function failureMessage(failure: unknown, L: Localize) {
  const code =
    typeof failure === "string"
      ? failure
      : failure instanceof ApiError
        ? failure.code
        : undefined;
  switch (code) {
    case "NOT_FOUND":
    case "FORBIDDEN":
    case "MODULE_DISABLED":
    case "MODULE_NOT_AVAILABLE":
    case "MODULE_ENTITLEMENT_REQUIRED":
      return L(
        "Dieser Vorgang oder Auftrag ist für dich nicht verfügbar.",
        "This operation or order is unavailable to you.",
      );
    case "SALES_ORDER_DRAFT_NOT_RELEASED":
      return L(
        "Der Auftrag ist noch nicht freigegeben.",
        "The order has not been released.",
      );
    case "ORDER_DIRECT_FULFILLMENT":
      return L(
        "Dieser Auftrag wird direkt erfüllt.",
        "This order uses direct fulfilment.",
      );
    case "DELIVERY_ORDER_CLOSED":
      return L(
        "Der Auftrag hat keine offene Liefermenge mehr.",
        "The order no longer has an outstanding delivery quantity.",
      );
    case "CONSOLIDATED_DELIVERY_ADDRESS_REQUIRED":
      return L(
        "Eine freigegebene Lieferadresse fehlt.",
        "A released delivery address is missing.",
      );
    case "CUSTOMER_SHIPPING_DESTINATION_MISMATCH":
      return L(
        "Lieferadresse und Zielland stimmen nicht überein.",
        "The delivery address and destination country differ.",
      );
    case "CONSOLIDATED_DELIVERY_INCOMPATIBLE":
      return L(
        "Die gewählten Aufträge gehören zu verschiedenen Liefergruppen. Prüfe die aktuelle Auswahl.",
        "The selected orders belong to different delivery groups. Review the current selection.",
      );
    case "CONSOLIDATED_DELIVERY_UNIT_REQUIRED":
      return L(
        "Mindestens einer gewählten Position fehlt die gebuchte Mengeneinheit.",
        "A selected line lacks a recorded unit of measure.",
      );
    case "CONSOLIDATED_DELIVERY_DATE_INVALID":
      return L(
        "Das Lieferdatum passt nicht zu allen ausgewählten Aufträgen.",
        "The delivery date is incompatible with the selected orders.",
      );
    case "PRODUCT_OPERATION_BLOCKED":
    case "PRODUCT_OPERATION_INCOMPLETE":
      return L(
        "Produkt- oder Transportregeln verhindern die Buchung. Prüfe die Transportangaben.",
        "Product or transport rules prevent booking. Review the transport details.",
      );
    case "DELIVERY_QUANTITY_EXCEEDS_OUTSTANDING":
      return L(
        "Eine Liefermenge überschreitet die offene Auftragsmenge.",
        "A delivery quantity exceeds its outstanding order quantity.",
      );
    case "DELIVERY_STOCK_UNAVAILABLE":
    case "QUANTITY_NOT_RESERVED":
      return L(
        "Der verfügbare Bestand reicht für die gewählten Mengen nicht aus.",
        "Available stock is insufficient for the selected quantities.",
      );
    case "DELIVERY_PREVIEW_CHANGED":
    case "ORDER_VERSION_CONFLICT":
      return L(
        "Bestand oder Auftrag haben sich geändert. Prüfe die aktualisierte Vorschau.",
        "Stock or the order changed. Review the refreshed preview.",
      );
    case "NONREPRESENTABLE_INTEGER_BASE_QUANTITY":
    case "SET_STOCK_QUANTITY_EXCEEDED":
      return L(
        "Die Menge muss in ganzen Bestandseinheiten oder Sets darstellbar sein.",
        "The quantity must convert to whole stock units or sets.",
      );
    case "RETRY_CONFLICT":
      return L(
        "Der Buchungsversuch passt nicht zur gespeicherten Anfrage.",
        "The booking attempt does not match the saved request.",
      );
    default:
      return L(
        "Die Sammellieferung konnte nicht verarbeitet werden.",
        "The combined delivery could not be processed.",
      );
  }
}

function destinationText(
  destination: SalesDeliveryAssistant["destination"],
  L: Localize,
) {
  if (!destination) return;
  const method = {
    delivery: L("Versand", "Shipping"),
    pickup: L("Abholung", "Collection"),
    service: L("Leistungsort", "Place of service"),
  };
  return `${method[destination.kind]} · ${destination.country}`;
}

function sameOrders(
  receipt: ConsolidatedDeliveryBooking,
  input: ConsolidatedDeliveryPreviewInput,
) {
  const expected = new Set(input.sources.map(({ orderId }) => orderId));
  return (
    receipt.orders.length === expected.size &&
    receipt.orders.every(({ orderId }) => expected.delete(orderId))
  );
}

function request(path: string, body: unknown) {
  return api<unknown>(path, {
    method: "POST",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
}

export function ConsolidatedDeliveryAction({
  orderIds,
  onChange,
}: {
  orderIds: readonly string[];
  onChange: () => void;
}) {
  const { identity, project, locale } = useWorkspace();
  const work = useSalesWork();
  const workKey = `consolidated-delivery:${identity.user.id}:${project.workspaceId}:${project.id}`;
  const attempt = useSyncExternalStore(
    work.subscribe,
    () => work.read<Attempt | undefined>(workKey, "attempt", undefined),
    noAttempt,
  );
  const [selection, setSelection] = useState<readonly string[]>();
  if (orderIds.length < 2 && !attempt && !selection) return null;
  const L: Localize = (de, en) => (locale === "de" ? de : en);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
        disabled={!attempt && orderIds.length > CONSOLIDATED_DELIVERY_LIMIT}
        onClick={() =>
          setSelection(
            attempt
              ? attempt.data.sources.map(({ orderId }) => orderId)
              : [...orderIds],
          )
        }
      >
        {attempt
          ? L("Sammelbuchung abgleichen", "Reconcile combined delivery")
          : L("Sammellieferung vorbereiten", "Prepare combined delivery")}
      </Button>
      {selection && (
        <ConsolidatedDelivery
          selection={selection}
          workKey={workKey}
          onChange={onChange}
          onClose={() => setSelection(undefined)}
        />
      )}
    </>
  );
}

function ConsolidatedDelivery({
  selection,
  workKey,
  onChange,
  onClose,
}: {
  selection: readonly string[];
  workKey: string;
  onChange: () => void;
  onClose: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const work = useSalesWork();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const path = `${financePath(project.id)}/sales/consolidated-deliveries`;
  const getAttempt = () =>
    work.read<Attempt | undefined>(workKey, "attempt", undefined);
  const attempt = useSyncExternalStore(work.subscribe, getAttempt, noAttempt);
  const setAttempt = (value: Attempt | undefined) =>
    work.write(workKey, "attempt", value, undefined);
  const [overview, setOverview] = useState<ConsolidatedDeliveryOverview>();
  const [groupId, setGroupId] = useState<string>();
  const [lineInputs, setLineInputs] = useState<Record<string, string>>({});
  const [lastInput, setLastInput] =
    useState<ConsolidatedDeliveryPreviewInput>();
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [booked, setBooked] = useState<ConsolidatedDeliveryBooking>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(!attempt);
  const [loadVersion, setLoadVersion] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const previewLock = useRef(false);
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const errorNotice = useRef<HTMLDivElement>(null);
  const quantityDetails = useRef<HTMLDetailsElement>(null);
  const busy = preparing || attempt?.status === "booking";

  useEffect(() => {
    if (work.read<Attempt | undefined>(workKey, "attempt", undefined)) return;
    let live = true;
    request(`${path}/overview`, { orderIds: selection })
      .then((response) => {
        if (!live) return;
        const next = consolidatedDeliveryOverviewView.parse(response);
        setOverview(next);
        const available = new Set(
          next.orders
            .filter(({ assistant }) => assistant)
            .map(({ orderId }) => orderId),
        );
        const eligible = next.groups.filter(
          ({ orderIds }) =>
            orderIds.filter((id) => available.has(id)).length >= 2,
        );
        setGroupId((previous) =>
          eligible.some(({ id }) => id === previous)
            ? previous
            : eligible[0]?.id,
        );
      })
      .catch((failure) => {
        if (live)
          setError(
            failureMessage(failure, (de, en) => (locale === "de" ? de : en)),
          );
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [loadVersion, locale, path, selection, work, workKey]);

  useEffect(() => {
    if (reviewed || booked || attempt?.status === "uncertain")
      focusHeading.current?.focus();
  }, [reviewed, booked, attempt]);

  const selectedGroup = overview?.groups.find(({ id }) => id === groupId);
  const orders = (selectedGroup?.orderIds ?? []).flatMap((id) => {
    const order = overview?.orders.find(({ orderId }) => orderId === id);
    return order?.assistant ? [order.assistant] : [];
  });

  function revealQuantities() {
    const details = quantityDetails.current;
    if (details) details.open = true;
    return details;
  }

  function reload() {
    setLoading(true);
    setLoadVersion((version) => version + 1);
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || previewLock.current || getAttempt()) return;

    const form = new FormData(event.currentTarget);
    const sources: ConsolidatedDeliveryPreviewInput["sources"] = [];
    for (const order of orders) {
      const lines: ConsolidatedDeliveryPreviewInput["sources"][number]["lines"] =
        [];
      for (const line of order.lines) {
        const value = (
          lineInputs[line.lineId] ?? String(line.recommended)
        ).trim();
        if (!value || /^0+(?:[.,]0+)?$/u.test(value)) continue;
        const quantity = parsePositionQuantity(value);
        if (quantity === undefined) {
          setError(
            L(
              "Gib für jede gewählte Position eine gültige Menge ein.",
              "Enter a valid quantity for each selected line.",
            ),
          );
          revealQuantities()
            ?.querySelector<HTMLElement>(`[data-line-id="${line.lineId}"]`)
            ?.focus();
          return;
        }
        lines.push({ lineId: line.lineId, quantity });
      }
      if (lines.length > 0) sources.push({ orderId: order.orderId, lines });
    }
    if (sources.length < 2) {
      setError(
        L(
          "Wähle Liefermengen in mindestens zwei Aufträgen derselben Gruppe.",
          "Enter quantities for at least two orders in the same group.",
        ),
      );
      revealQuantities()?.querySelector("summary")?.focus();
      return;
    }
    const input = consolidatedDeliveryPreviewInput.safeParse({
      deliveredOn: form.get("deliveredOn"),
      transport: saleTransportFromForm(form),
      sources,
    });
    if (!input.success) {
      setError(
        L(
          "Prüfe Lieferdatum, Transportangaben und die gewählten Mengen.",
          "Check the delivery date, transport details and selected quantities.",
        ),
      );
      return;
    }
    previewLock.current = true;
    setPreparing(true);
    setError(undefined);
    setLastInput(input.data);
    try {
      const preview = consolidatedDeliveryPreviewView.parse(
        await request(`${path}/preview`, input.data),
      );
      setReviewed({ input: input.data, preview });
    } catch (failure) {
      setError(failureMessage(failure, L));
    } finally {
      previewLock.current = false;
      setPreparing(false);
    }
  }

  async function book(data: Attempt["data"]) {
    const previous = getAttempt();
    if (previous?.status === "booking") return;
    setAttempt({ status: "booking", data });
    setError(undefined);
    try {
      const receipt = consolidatedDeliveryBookingView.parse(
        await request(
          `${path}/book`,
          consolidatedDeliveryBookingInput.parse(data),
        ),
      );
      if (!sameOrders(receipt, data))
        throw new Error("Unexpected combined delivery");
      setBooked(receipt);
      setReviewed(undefined);
      setAttempt(undefined);
      onChange();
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
        reload();
        requestAnimationFrame(() => errorNotice.current?.focus());
      }
    }
  }

  return (
    <Modal
      title={L("Sammellieferung", "Combined delivery")}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <div
        className="work-stack min-w-0"
        data-testid="sales-consolidated-delivery"
      >
        {error && (
          <div ref={errorNotice} tabIndex={-1}>
            <Alert kind="error">{error}</Alert>
          </div>
        )}
        {booked ? (
          <section
            className="work-stack"
            data-testid="sales-consolidation-receipt"
          >
            <h3 ref={focusHeading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
              {L("Sammellieferung gebucht", "Combined delivery booked")}
            </h3>
            <p className="[overflow-wrap:anywhere]">{booked.reference}</p>
            <Button asChild size="sm" className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]">
              <AppLink
                href={deliveryRecordHref(hrefOf("sales-record"), booked.id)}
              >
                {L("Lieferschein öffnen", "Open delivery note")}
              </AppLink>
            </Button>
          </section>
        ) : attempt ? (
          attempt.status === "booking" ? (
            <Loading
              label={L(
                "Sammellieferung wird gebucht …",
                "Booking combined delivery…",
              )}
            />
          ) : (
            <section className="work-stack">
              <h3 ref={focusHeading} tabIndex={-1} className="[font-weight:var(--ods-weight-semibold)]">
                {L("Ausgang unbekannt", "Outcome unknown")}
              </h3>
              <p>
                {L(
                  "Gleiche die ursprüngliche Buchung ab, bevor du einen neuen Liefervorgang beginnst.",
                  "Reconcile the original booking before starting another delivery.",
                )}
              </p>
              <Button type="button" onClick={() => void book(attempt.data)}>
                {L("Buchung abgleichen", "Reconcile booking")}
              </Button>
            </section>
          )
        ) : (
          <>
            {loading ? (
              <Loading
                label={L(
                  "Liefergruppen werden geprüft …",
                  "Checking delivery groups…",
                )}
              />
            ) : !overview ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setError(undefined);
                  reload();
                }}
              >
                {L("Erneut versuchen", "Try again")}
              </Button>
            ) : (
              <>
                <div className={reviewed ? "hidden" : "work-stack min-w-0"}>
                  <DeliveryGroups
                    overview={overview}
                    active={groupId}
                    onSelect={setGroupId}
                    L={L}
                  />
                  {orders.length >= 2 ? (
                    <form
                      className="work-stack min-w-0"
                      key={groupId}
                      onSubmit={(event) => void review(event)}
                    >
                      <fieldset
                        className="work-stack min-w-0"
                        disabled={preparing}
                      >
                        <FollowupReview
                          summary={
                            <p>
                              {L(
                                "Die verfügbaren Liefermengen sind vorausgefüllt.",
                                "Available quantities are prefilled.",
                              )}
                            </p>
                          }
                          detailsLabel={L(
                            "Mengen je Auftrag bearbeiten",
                            "Edit quantities by order",
                          )}
                          detailsRef={quantityDetails}
                          details={orders.map((order) => (
                            <QuantityEditor
                              key={order.orderId}
                              order={order}
                              locale={locale}
                              L={L}
                              values={lineInputs}
                              onInput={(id, value) =>
                                setLineInputs((previous) => ({
                                  ...previous,
                                  [id]: value,
                                }))
                              }
                            />
                          ))}
                        />
                        <label className="work-stack">
                          {L("Lieferdatum", "Delivery date")}
                          <Input
                            type="date"
                            name="deliveredOn"
                            defaultValue={
                              lastInput?.deliveredOn ?? orders[0]?.deliveredOn
                            }
                            required
                          />
                        </label>
                        <SaleTransportFields
                          L={L}
                          initial={lastInput?.transport}
                        />
                        <Button type="submit">
                          {L(
                            "Sammellieferung prüfen",
                            "Preview combined delivery",
                          )}
                        </Button>
                      </fieldset>
                    </form>
                  ) : (
                    <Empty
                      title={L(
                        "Keine kompatible Liefergruppe.",
                        "No compatible delivery group.",
                      )}
                    />
                  )}
                </div>
                {reviewed && (
                  <section
                    className="work-stack min-w-0"
                    data-testid="sales-consolidation-preview"
                  >
                    <h3
                      ref={focusHeading}
                      tabIndex={-1}
                      className="[font-weight:var(--ods-weight-semibold)]"
                    >
                      {L(
                        "Vorschau der Sammellieferung",
                        "Combined delivery preview",
                      )}
                    </h3>
                    <CombinedReview
                      preview={reviewed.preview}
                      locale={locale}
                      L={L}
                    />
                    <div className="flex flex-wrap gap-ods-8">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setReviewed(undefined)}
                      >
                        {L("Mengen bearbeiten", "Edit quantities")}
                      </Button>
                      <Button
                        type="button"
                        onClick={() =>
                          void book({
                            ...reviewed.input,
                            approvalHash: reviewed.preview.approvalHash,
                            confirmed: true,
                            externalKey: crypto.randomUUID(),
                          })
                        }
                      >
                        {L("Sammellieferung buchen", "Book combined delivery")}
                      </Button>
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function CombinedReview({
  preview,
  locale,
  L,
}: {
  preview: ConsolidatedDeliveryPreview;
  locale: string;
  L: Localize;
}) {
  const count = preview.orders.reduce(
    (total, order) => total + order.lines.length,
    0,
  );
  return (
    <FollowupReview
      summary={
        <FollowupMetrics
          items={[
            {
              label: L("Lieferdatum", "Delivery date"),
              value: (
                <time dateTime={preview.deliveredOn}>
                  {preview.deliveredOn}
                </time>
              ),
            },
            ...(preview.destination
              ? [
                  {
                    label: L("Lieferziel", "Destination"),
                    value: destinationText(preview.destination, L),
                  },
                ]
              : []),
            { label: L("Aufträge", "Orders"), value: preview.orders.length },
            { label: L("Positionen", "Positions"), value: count },
          ]}
        />
      }
      detailsLabel={L(
        "Lieferpositionen nach Auftrag prüfen",
        "Review delivery positions by order",
      )}
      details={
        <ul className="work-stack m-0 list-none p-0">
          {preview.orders.map((order) => (
            <li
              key={order.orderId}
              className="work-stack min-w-0 border-t border-ods-border-default pt-ods-12"
              data-testid="sales-consolidation-reviewed-order"
              data-order-id={order.orderId}
            >
              <strong className="[overflow-wrap:anywhere]">
                {order.orderReference}
              </strong>
              {order.lines.map((line) => (
                <div key={line.lineId} className="grid gap-ods-4">
                  <span>{line.description}</span>
                  <FollowupMetrics
                    items={[
                      {
                        label: L("Jetzt liefern", "Deliver now"),
                        value: formatQuantity(line.quantity, line.unit, locale),
                      },
                      {
                        label: L("Offener Rest", "Outstanding after booking"),
                        value: formatQuantity(
                          line.remaining,
                          line.unit,
                          locale,
                        ),
                      },
                    ]}
                  />
                </div>
              ))}
            </li>
          ))}
        </ul>
      }
    />
  );
}

function formatQuantity(
  quantity: SalesQuantity,
  unit: string | undefined,
  locale: string,
) {
  return [displaySalesQuantity(quantity, locale), unit]
    .filter(Boolean)
    .join(" ");
}

function reference(order: OverviewOrder | undefined, id: string) {
  return order?.orderReference ?? order?.assistant?.orderReference ?? id;
}

function DeliveryGroups({
  overview,
  active,
  onSelect,
  L,
}: {
  overview: ConsolidatedDeliveryOverview;
  active?: string;
  onSelect: (id: string) => void;
  L: Localize;
}) {
  const assigned = new Set(overview.groups.flatMap(({ orderIds }) => orderIds));
  const entries = new Map(
    overview.orders.map((order) => [order.orderId, order]),
  );
  const separated = overview.orders.filter(
    (order) => !assigned.has(order.orderId),
  );
  return (
    <fieldset className="work-stack min-w-0">
      <legend>{L("Liefergruppen", "Delivery groups")}</legend>
      {overview.groups.map(({ id, orderIds, reasons }) => {
        const references = orderIds
          .map((id) => reference(entries.get(id), id))
          .join(", ");
        const eligible =
          orderIds.filter((id) => entries.get(id)?.assistant).length >= 2;
        return (
          <div
            key={id}
            className="panel work-stack min-w-0 p-ods-12"
            data-testid="sales-consolidation-group"
            data-group-id={id}
          >
            {eligible ? (
              <label className="flex min-h-[var(--ods-mobile-touch-target)] min-w-0 items-center gap-ods-8">
                <input
                  type="radio"
                  name="deliveryGroup"
                  value={id}
                  checked={active === id}
                  onChange={() => onSelect(id)}
                />
                <span className="[overflow-wrap:anywhere]">{references}</span>
              </label>
            ) : (
              <p className="[overflow-wrap:anywhere]">{references}</p>
            )}
            {!eligible && (
              <Badge>{L("Einzellieferung", "Separate delivery")}</Badge>
            )}
            {reasons.length > 0 && (
              <p className="muted text-ods-label">
                {L("Abweichende Angaben", "Different details")}
                {" · "}
                {reasons.map((reason) => differenceLabel(reason, L)).join(", ")}
              </p>
            )}
            {orderIds.map((id) => {
              const unavailable = entries.get(id)?.unavailableCode;
              return (
                unavailable && (
                  <p key={id} className="muted text-ods-label">
                    {failureMessage(unavailable, L)}
                  </p>
                )
              );
            })}
          </div>
        );
      })}
      {separated.map((order) => (
        <div
          key={order.orderId}
          className="panel work-stack min-w-0 p-ods-12"
          data-testid="sales-consolidation-unavailable"
        >
          <strong className="[overflow-wrap:anywhere]">
            {reference(order, order.orderId)}
          </strong>
          <p className="muted text-ods-label">
            {failureMessage(order.unavailableCode, L)}
          </p>
        </div>
      ))}
    </fieldset>
  );
}

function QuantityEditor({
  order,
  locale,
  L,
  values,
  onInput,
}: {
  order: SalesDeliveryAssistant;
  locale: string;
  L: Localize;
  values: Record<string, string>;
  onInput: (id: string, value: string) => void;
}) {
  return (
    <section
      className="panel work-stack min-w-0 p-ods-12"
      data-testid="sales-consolidation-source"
      data-order-id={order.orderId}
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
        {order.orderReference}
      </h3>
      {order.lines.map((line) => (
        <div
          className="grid min-w-0 gap-ods-8 border-t border-ods-border-default pt-ods-12 orbit-shipment-parcel-wide:grid-cols-2"
          key={line.lineId}
        >
          <div className="min-w-0">
            <p className="[font-weight:var(--ods-weight-medium)] [overflow-wrap:anywhere]">
              {line.description}
            </p>
            <dl className="record-detail text-ods-label">
              <div>
                <dt>{L("Offen", "Outstanding")}</dt>
                <dd>{formatQuantity(line.outstanding, line.unit, locale)}</dd>
              </div>
              {line.physical && (
                <div>
                  <dt>{L("Reserviert", "Reserved")}</dt>
                  <dd>{formatQuantity(line.reserved, line.unit, locale)}</dd>
                </div>
              )}
              {line.available !== null && (
                <div>
                  <dt>{L("Zusätzlich verfügbar", "Available to add")}</dt>
                  <dd>{formatQuantity(line.available, line.unit, locale)}</dd>
                </div>
              )}
            </dl>
          </div>
          <label className="work-stack">
            <span>{L("Jetzt liefern", "Deliver now")}</span>
            <Input
              type="text"
              inputMode="decimal"
              aria-label={`${L("Jetzt liefern", "Deliver now")} · ${line.description}`}
              data-line-id={line.lineId}
              value={
                values[line.lineId] ??
                displaySalesQuantity(line.recommended, locale)
              }
              onChange={(event) =>
                onInput(line.lineId, event.currentTarget.value)
              }
            />
          </label>
        </div>
      ))}
    </section>
  );
}
