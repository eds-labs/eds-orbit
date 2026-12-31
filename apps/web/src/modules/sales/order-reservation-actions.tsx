"use client";

import {
  useEffect,
  useId,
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
  Select,
} from "@/components/ui/primitives";
import { api, ApiError, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  compareSalesQuantities,
  wholeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  salesOrderReservationReceiptView,
  salesOrderReservationRequestView,
  type SalesOrderReservationInput,
  type SalesOrderReservationReceipt,
  type SalesOrderReservations,
} from "../../../../../packages/schemas/src/sales-order-reservation";
import {
  orderReservationPath,
  ReservationAvailability,
  reservationQuantity,
} from "./order-reservation-panel";
import {
  hasSalesQuantity,
  parsePositionQuantity,
} from "./sales-position-values";
import { useSalesWork } from "./work-tabs";

const editorTitle = (locale: Locale) =>
  locale === "de" ? "Reservierungen bearbeiten" : "Manage reservations";

type Attempt = {
  readonly input: Readonly<SalesOrderReservationInput>;
} & (
  | { status: "sending" | "checking" | "unknown" | "absent" | "mismatch" }
  | { status: "confirmed"; receipt: SalesOrderReservationReceipt }
);

type Problem = { message: string; needsRefresh?: boolean };
const stale = new Set(["ORDER_RESERVATION_CHANGED", "STOCK_UNAVAILABLE"]);
const inaccessible = new Set([
  "FORBIDDEN",
  "UNAUTHENTICATED",
  "MODULE_DISABLED",
  "MODULE_DEPENDENCY_DISABLED",
  "MODULE_ENTITLEMENT_REQUIRED",
  "MODULE_NOT_AVAILABLE",
  "MODULE_NOT_FOUND",
  "ORGANIZATION_MODULE_DISABLED",
  "INVENTORY_DISABLED",
  "NOT_FOUND",
]);

function rejection(error: ApiError, locale: Locale): Problem | undefined {
  const de = locale === "de";
  if (stale.has(error.code)) {
    return {
      message:
        error.code === "STOCK_UNAVAILABLE"
          ? de
            ? "Der Bestand reicht für diese Zielmenge nicht aus."
            : "There is insufficient stock for this target."
          : de
            ? "Die Reservierung oder der verfügbare Bestand hat sich geändert."
            : "The reservation or available stock has changed.",
      needsRefresh: true,
    };
  }
  if (inaccessible.has(error.code)) {
    return {
      message: de
        ? "Du hast keinen Zugriff mehr auf diese Buchung."
        : "You no longer have permission for this booking.",
      needsRefresh: true,
    };
  }
  switch (error.code) {
    case "NONREPRESENTABLE_INTEGER_BASE_QUANTITY":
      return {
        message: de
          ? "Die Zielmenge muss eine ganze Anzahl in der Bestandsbasiseinheit ergeben."
          : "The target must convert to a whole quantity in the stock base unit.",
      };
    case "SET_STOCK_QUANTITY_EXCEEDED":
      return {
        message: de
          ? "Gib eine gültige Anzahl ganzer Sets ein."
          : "Enter a valid whole number of sets.",
      };
    case "ORDER_RESERVATION_CLOSED":
    case "SERVICE_RESERVATION_NOT_REQUIRED":
    case "ORDER_DIRECT_FULFILLMENT":
    case "RESERVATION_POSITION_UNAVAILABLE":
    case "ARTICLE_STOCK_DISABLED":
      return {
        message: de
          ? "Für diese Position kann keine Reservierung mehr gebucht werden."
          : "Reservations can no longer be booked for this line.",
        needsRefresh: true,
      };
    case "PRODUCT_OPERATION_BLOCKED":
    case "PRODUCT_OPERATION_INCOMPLETE":
      return {
        message: de
          ? "Die Produktanforderungen erlauben keine zusätzliche Reservierung."
          : "The product requirements do not allow an additional reservation.",
      };
    case "VALIDATION_FAILED":
      return {
        message: de
          ? "Prüfe die eingegebene Zielmenge."
          : "Check the target quantity entered.",
      };
  }
}

function unloadWarning(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

export function OrderReservationActions({
  orderId,
  canAccess,
  canStart,
  onChange,
}: {
  orderId: string;
  canAccess: boolean;
  canStart: boolean;
  onChange: () => void;
}) {
  const { locale } = useWorkspace();
  const key = `order-reservation:${orderId}`;
  const work = useSalesWork();
  const attempt = useSyncExternalStore(
    work.subscribe,
    () => work.read<Attempt | undefined>(key, "attempt", undefined),
    () => undefined,
  );
  const [open, setOpen] = useState(false);
  const unresolved = Boolean(attempt && attempt.status !== "confirmed");
  useEffect(() => {
    if (!unresolved) return;
    window.addEventListener("beforeunload", unloadWarning);
    return () => window.removeEventListener("beforeunload", unloadWarning);
  }, [unresolved]);

  if (!canAccess || (!canStart && !attempt)) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
        onClick={() => setOpen(true)}
      >
        {editorTitle(locale)}
      </Button>
      {!open && unresolved && (
        <p className="field-hint" role="status">
          {locale === "de"
            ? "Buchungsergebnis offen"
            : "Booking result unresolved"}
        </p>
      )}
      {open && (
        <ReservationEditor
          orderId={orderId}
          workKey={key}
          canStart={canStart}
          onClose={() => setOpen(false)}
          onChange={onChange}
        />
      )}
    </>
  );
}

function ReservationEditor({
  orderId,
  workKey,
  canStart,
  onClose,
  onChange,
}: {
  orderId: string;
  workKey: string;
  canStart: boolean;
  onClose: () => void;
  onChange: () => void;
}) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const path = orderReservationPath(project.id, orderId);
  const resource = useResource<SalesOrderReservations>(path);
  const work = useSalesWork();
  const currentAttempt = () =>
    work.read<Attempt | undefined>(workKey, "attempt", undefined);
  const attempt = useSyncExternalStore(
    work.subscribe,
    currentAttempt,
    () => undefined,
  );
  const setAttempt = (value: Attempt | undefined) =>
    work.write(workKey, "attempt", value, undefined);
  const [latest, setLatest] = useState<SalesOrderReservations>();
  const [selectedId, setSelectedId] = useState("");
  const [target, setTarget] = useState<string>();
  const [problem, setProblem] = useState<Problem>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshingRef = useRef(false);
  const successHeading = useRef<HTMLHeadingElement>(null);
  const quantityId = useId();
  const lineSelectId = useId();

  const data = refreshFailed
    ? null
    : (latest ??
      (resource.path === path && !resource.loading ? resource.data : null));
  const readError =
    !latest && resource.errorPath === path ? resource.error : null;
  const selectedLineId = attempt?.input.lineId ?? selectedId;
  const line =
    data?.lines.find((entry) => entry.lineId === selectedLineId) ??
    (!selectedLineId
      ? (data?.lines.find(({ open }) => hasSalesQuantity(open)) ??
        data?.lines[0])
      : undefined);
  const quantity =
    target ?? (line ? String(line.bound).replace(".", de ? "," : ".") : "");
  const canBook =
    canStart &&
    data?.canWrite &&
    !attempt &&
    !refreshing &&
    !problem?.needsRefresh;
  const busy =
    refreshing ||
    attempt?.status === "sending" ||
    attempt?.status === "checking";
  const receipt = attempt?.status === "confirmed" ? attempt.receipt : null;

  useEffect(() => {
    if (receipt) successHeading.current?.focus();
  }, [receipt]);

  function record(
    status: Exclude<Attempt["status"], "confirmed">,
    input: Readonly<SalesOrderReservationInput>,
  ) {
    setAttempt({ status, input });
  }

  function accept(input: Readonly<SalesOrderReservationInput>, raw: unknown) {
    const parsed = salesOrderReservationReceiptView.safeParse(raw);
    if (!parsed.success) {
      record("unknown", input);
      return;
    }
    const receipt = parsed.data;
    if (
      receipt.orderId !== orderId ||
      receipt.lineId !== input.lineId ||
      receipt.externalKey !== input.externalKey ||
      compareSalesQuantities(receipt.target, input.quantity) !== 0
    ) {
      record("mismatch", input);
      return;
    }
    setAttempt({ status: "confirmed", input, receipt });
  }

  async function send(
    input: Readonly<SalesOrderReservationInput>,
    afterCheck = false,
  ) {
    record("sending", input);
    try {
      const response = await api<unknown>(path, {
        method: "POST",
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(20_000),
      });
      accept(input, response);
    } catch (error) {
      const failure =
        error instanceof ApiError && error.status < 500 ? error : null;
      const refused = failure ? rejection(failure, locale) : undefined;
      if (failure?.code === "RETRY_CONFLICT") {
        record("mismatch", input);
      } else if (
        failure &&
        refused &&
        (!afterCheck || !inaccessible.has(failure.code))
      ) {
        setAttempt(undefined);
        setProblem(refused);
      } else {
        record("unknown", input);
      }
    }
  }

  async function check(retry: boolean) {
    const current = currentAttempt();
    if (
      !current ||
      (current.status !== "unknown" &&
        current.status !== "absent" &&
        current.status !== "mismatch")
    )
      return;
    const { input, status } = current;
    record("checking", input);
    try {
      const raw = await api<unknown>(`${path}/requests/${input.externalKey}`, {
        signal: AbortSignal.timeout(10_000),
      });
      const { receipt } = salesOrderReservationRequestView.parse(raw);
      if (receipt) accept(input, receipt);
      else if (retry && status !== "mismatch") await send(input, true);
      else record(status === "mismatch" ? status : "absent", input);
    } catch (error) {
      record(
        error instanceof ApiError &&
          error.status === 409 &&
          error.code === "RETRY_CONFLICT"
          ? "mismatch"
          : status === "mismatch"
            ? status
            : "unknown",
        input,
      );
    }
  }

  async function refreshAvailability() {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const current = await api<SalesOrderReservations>(path, {
        signal: AbortSignal.timeout(10_000),
      });
      setLatest(current);
      if (
        selectedLineId &&
        !current.lines.some(({ lineId }) => lineId === selectedLineId)
      ) {
        setSelectedId("");
        setTarget(undefined);
      }
      setProblem(undefined);
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
      setProblem({
        message: de
          ? "Bestand und Reservierung konnten nicht aktualisiert werden."
          : "Could not refresh stock and the reservation.",
        needsRefresh: true,
      });
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !line ||
      !canBook ||
      !hasSalesQuantity(line.open) ||
      refreshingRef.current ||
      currentAttempt()
    )
      return;
    const entered = /^0+(?:[.,]0{1,6})?$/u.test(quantity.trim())
      ? 0
      : parsePositionQuantity(quantity);
    if (
      entered === undefined ||
      compareSalesQuantities(entered, line.open) > 0
    ) {
      setProblem({
        message: de
          ? "Gib eine Zielmenge zwischen 0 und der offenen Menge ein."
          : "Enter a target between 0 and the outstanding quantity.",
      });
      return;
    }
    if (
      line.positions.some(
        ({ quantityPerSet }) => quantityPerSet !== undefined,
      ) &&
      wholeSalesQuantity(entered) === null
    ) {
      setProblem({
        message: de
          ? "Reserviere eine ganze Anzahl Sets."
          : "Reserve a whole number of sets.",
      });
      return;
    }
    setProblem(undefined);
    void send({
      externalKey: crypto.randomUUID(),
      lineId: line.lineId,
      version: line.version,
      quantity: entered,
    });
  }

  function close() {
    if (busy) return;
    if (receipt) setAttempt(undefined);
    onClose();
    if (receipt || (!attempt && problem?.needsRefresh)) onChange();
  }

  return (
    <Modal title={editorTitle(locale)} onClose={close} wide>
      <div
        className="work-stack min-w-0"
        data-testid="sales-order-reservation-editor"
        aria-busy={busy}
      >
        {receipt ? (
          <section
            className="work-stack min-w-0"
            data-testid="sales-order-reservation-receipt"
          >
            <Alert kind="success">
              <h3 ref={successHeading} tabIndex={-1}>
                {de ? "Buchung erfasst" : "Booking recorded"}
              </h3>
              <p>
                {reservationQuantity(receipt.before, line?.unit, locale)} →{" "}
                {reservationQuantity(receipt.target, line?.unit, locale)}
              </p>
            </Alert>
            <p className="field-hint [overflow-wrap:anywhere]">
              {de ? "Vorgangskennung" : "Booking reference"} ·{" "}
              <code>{receipt.externalKey}</code>
            </p>
            <div>
              <Button onClick={close}>{de ? "Schließen" : "Close"}</Button>
            </div>
          </section>
        ) : attempt && attempt.status !== "confirmed" ? (
          <BookingRecovery
            attempt={attempt}
            unit={line?.unit}
            locale={locale}
            onCheck={check}
          />
        ) : (
          <>
            {problem && (
              <Alert kind="error">
                <p>{problem.message}</p>
                {problem.needsRefresh && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-ods-8"
                    disabled={refreshing}
                    onClick={() => void refreshAvailability()}
                  >
                    {de
                      ? "Verfügbarkeit aktualisieren"
                      : "Refresh availability"}
                  </Button>
                )}
              </Alert>
            )}
            {readError && !refreshFailed ? (
              <Alert kind="error">
                <p>
                  {de
                    ? "Die Reservierungsdaten sind nicht verfügbar."
                    : "Reservation data is unavailable."}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-ods-8"
                  onClick={resource.refresh}
                >
                  {de ? "Erneut versuchen" : "Try again"}
                </Button>
              </Alert>
            ) : !data && !refreshFailed ? (
              <Loading
                label={
                  de
                    ? "Reservierungen werden geladen …"
                    : "Loading reservations…"
                }
              />
            ) : data && !data.lines.length ? (
              <Empty
                title={
                  de
                    ? "Keine Lagerpositionen für diesen Auftrag."
                    : "No stock lines for this order."
                }
              />
            ) : data ? (
              <form className="work-stack min-w-0" onSubmit={save}>
                <label htmlFor={lineSelectId}>
                  {de ? "Auftragsposition" : "Order line"}
                </label>
                <Select
                  density="compact"
                  id={lineSelectId}
                  className="min-h-[var(--ods-mobile-touch-target)] min-w-0 max-w-full"
                  value={line?.lineId ?? ""}
                  disabled={refreshing}
                  onChange={(event) => {
                    setSelectedId(event.currentTarget.value);
                    setTarget(undefined);
                    if (!problem?.needsRefresh) setProblem(undefined);
                  }}
                >
                  {!line && (
                    <option value="">
                      {de ? "Position auswählen" : "Choose a line"}
                    </option>
                  )}
                  {data.lines.map((entry) => (
                    <option key={entry.lineId} value={entry.lineId}>
                      {entry.description}
                    </option>
                  ))}
                </Select>
                {line && (
                  <ReservationAvailability line={line} locale={locale} />
                )}
                {line &&
                data.canWrite &&
                canStart &&
                hasSalesQuantity(line.open) ? (
                  <>
                    <label htmlFor={quantityId}>
                      {de ? "Zielreservierung" : "Target reservation"}
                    </label>
                    <Input
                      id={quantityId}
                      inputMode="decimal"
                      value={quantity}
                      maxLength={14}
                      required
                      disabled={!canBook}
                      onChange={(event) => {
                        setTarget(event.currentTarget.value);
                        setProblem(undefined);
                      }}
                    />
                    <div>
                      <Button type="submit" disabled={!canBook}>
                        {de ? "Reservierung buchen" : "Save reservation"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="field-hint">
                    {de
                      ? "Buchungen sind für diese Auswahl nicht verfügbar."
                      : "Bookings are unavailable for this selection."}
                  </p>
                )}
              </form>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}

function BookingRecovery({
  attempt,
  unit,
  locale,
  onCheck,
}: {
  attempt: Exclude<Attempt, { status: "confirmed" }>;
  unit?: string;
  locale: Locale;
  onCheck: (retry: boolean) => Promise<void>;
}) {
  const de = locale === "de";
  const busy = attempt.status === "sending" || attempt.status === "checking";
  const text = {
    sending: de ? "Die Reservierung wird gebucht …" : "Submitting reservation…",
    checking: de
      ? "Das Buchungsergebnis wird geprüft …"
      : "Checking booking status…",
    unknown: de
      ? "Das Buchungsergebnis ist noch offen."
      : "The booking result is still unknown.",
    absent: de
      ? "Für diese Kennung wurde noch keine Buchung gefunden."
      : "No booking was found for this reference yet.",
    mismatch: de
      ? "Die Buchungsdaten zu dieser Kennung stimmen nicht mit der Anfrage überein."
      : "The booking linked to this reference does not match the request.",
  }[attempt.status];
  return (
    <Alert kind={attempt.status === "mismatch" ? "error" : "warning"}>
      <div className="work-stack min-w-0">
        <p>{text}</p>
        <p>
          {de ? "Zielreservierung" : "Target reservation"} ·{" "}
          {reservationQuantity(attempt.input.quantity, unit, locale)}
        </p>
        <p className="[overflow-wrap:anywhere]">
          {de ? "Vorgangskennung" : "Booking reference"} ·{" "}
          <code>{attempt.input.externalKey}</code>
        </p>
        {!busy && (
          <div className="flex flex-wrap gap-ods-8">
            <Button
              type="button"
              variant="outline"
              onClick={() => void onCheck(false)}
            >
              {de ? "Buchungsstatus prüfen" : "Check booking status"}
            </Button>
            {attempt.status !== "mismatch" && (
              <Button type="button" onClick={() => void onCheck(true)}>
                {de
                  ? "Dieselbe Reservierung erneut senden"
                  : "Retry same reservation"}
              </Button>
            )}
          </div>
        )}
      </div>
    </Alert>
  );
}
