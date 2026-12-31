"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import {
  salesProcurementReference,
  type SalesProcurementOptions,
  type SalesProcurementReason,
  type SalesProcurementReference,
  type SalesProcurementRequest,
  type SalesProcurementView,
} from "../../../../../packages/schemas/src/sales-procurement";
import { financePath } from "./api";
import type { Localize } from "./offer-suggestions";
import {
  displaySalesQuantity,
  type SalesQuantity,
} from "./sales-position-values";

type Line = SalesProcurementView["lines"][number];

export function useOrderProcurement(orderId: string, enabled: boolean) {
  const { project } = useWorkspace();
  const path = `${financePath(project.id)}/sales/orders/${orderId}/procurement`;
  return {
    path,
    status: useResource<SalesProcurementView>(enabled ? path : null),
  };
}

function quantity(value: SalesQuantity, unit: string | null, locale: string) {
  return [displaySalesQuantity(value, locale), unit].filter(Boolean).join(" ");
}

function procurementState(
  state: SalesProcurementReference["status"],
  L: Localize,
) {
  return {
    draft: L("Bestellentwurf", "Purchase order draft"),
    open: L("Bestellt", "Ordered"),
    partial: L("Teilweise eingegangen", "Partially received"),
    completed: L("Vollständig eingegangen", "Fully received"),
    cancelled: L("Storniert", "Canceled"),
  }[state];
}

function reasonLabel(reason: SalesProcurementReason, L: Localize) {
  return {
    eligible: L("Kann beschafft werden", "Eligible for purchasing"),
    not_stock_position: L(
      "Keine zugeordnete Lagerposition",
      "No linked stock position",
    ),
    set_requires_review: L(
      "Set-Komponenten im Einkauf prüfen",
      "Review set components in Purchasing",
    ),
    warehouse_stock_available: L(
      "Bestand zur Zuteilung verfügbar",
      "Stock available to allocate",
    ),
    stock_unavailable: L(
      "Lagerbestand konnte nicht geprüft werden",
      "Stock availability could not be checked",
    ),
    no_demand: L("Kein offener Bedarf", "No remaining demand"),
    order_closed: L("Auftrag geschlossen", "Order closed"),
    direct_fulfillment: L(
      "Auftrag im Direktversand",
      "Order assigned to dropshipping",
    ),
    already_referenced: L(
      "Bereits an den Einkauf übergeben",
      "Already handed off to Purchasing",
    ),
  }[reason];
}

function purchaseReferenceHref(
  queue: string,
  reference: SalesProcurementReference,
) {
  const params = reference.orderId
    ? new URLSearchParams({ order: reference.orderId })
    : new URLSearchParams({ draft: reference.draftId });
  return `${queue}?${params}`;
}

function PurchaseReference({
  reference,
  purchaseQueue,
  locale,
  L,
}: {
  reference: SalesProcurementReference;
  purchaseQueue?: string;
  locale: "de" | "en";
  L: Localize;
}) {
  const label = reference.number
    ? L(
        `Bestellung ${reference.number} öffnen`,
        `Open purchase order ${reference.number}`,
      )
    : L("Bestellentwurf öffnen", "Open purchase order draft");
  return (
    <div className="work-inline min-w-0">
      <Badge tone={reference.status === "completed" ? "success" : "neutral"}>
        {procurementState(reference.status, L)}
      </Badge>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {reference.supplierName} ·{" "}
        {quantity(reference.quantity, reference.unitCode, locale)}
      </span>
      {purchaseQueue ? (
        <AppLink
          className="text-link"
          href={purchaseReferenceHref(purchaseQueue, reference)}
        >
          {label}
        </AppLink>
      ) : reference.number ? (
        <span>
          {L(
            `Bestellung ${reference.number}`,
            `Purchase order ${reference.number}`,
          )}
        </span>
      ) : null}
    </div>
  );
}

export function OrderProcurementStatus({
  status,
  selectedLine,
  purchaseQueue,
}: {
  status: ReturnType<typeof useOrderProcurement>["status"];
  selectedLine?: string;
  purchaseQueue?: string;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const title = L("Beschaffung", "Purchasing");
  const purchasing = status.data?.purchasing;
  const lines = status.data?.lines ?? [];
  const visible = lines.filter(
    (line) =>
      line.reference ||
      line.lineId === selectedLine ||
      ![
        "not_stock_position",
        "no_demand",
        "order_closed",
        "direct_fulfillment",
      ].includes(line.reason),
  );
  return (
    <section
      className="work-stack min-w-0"
      aria-label={title}
      data-testid="sales-order-procurement"
    >
      <h3>{title}</h3>
      {status.loading && (
        <Loading
          label={L("Beschaffung wird geladen …", "Loading purchasing…")}
        />
      )}
      {status.error && (
        <Alert kind="error">
          {L(
            "Der Beschaffungsstatus konnte nicht geladen werden.",
            "Purchasing status could not be loaded.",
          )}
        </Alert>
      )}
      {purchasing === "unavailable" && (
        <p className="muted text-ods-label">
          {L(
            "Einkauf ist in diesem Projekt nicht verfügbar.",
            "Purchasing is unavailable in this project.",
          )}
        </p>
      )}
      {purchasing === "none" && (
        <p className="muted text-ods-label">
          {L(
            "Dir fehlt der Zugriff auf den Einkauf.",
            "You do not have access to Purchasing.",
          )}
        </p>
      )}
      {(purchasing === "read" || purchasing === "write") &&
        (visible.length ? (
          <ul className="work-stack min-w-0">
            {visible.map((line) => (
              <li
                key={line.lineId}
                className="grid min-w-0 gap-ods-4 border-b border-[var(--border)] py-ods-8 last:border-b-0"
                data-procurement-line={line.lineId}
                aria-current={line.lineId === selectedLine || undefined}
              >
                <div className="work-inline">
                  <strong className="min-w-0 [overflow-wrap:anywhere]">
                    {line.label}
                  </strong>
                  {line.lineId === selectedLine && (
                    <Badge>{L("Rückstandsposition", "Backlog item")}</Badge>
                  )}
                </div>
                <span className="muted text-ods-label">
                  {L("Offener Bedarf", "Remaining demand")}{" "}
                  {quantity(line.need, line.unit, locale)}
                </span>
                {line.reference ? (
                  <PurchaseReference
                    reference={line.reference}
                    purchaseQueue={purchaseQueue}
                    locale={locale}
                    L={L}
                  />
                ) : (
                  <span className="text-ods-label">{reasonLabel(line.reason, L)}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted text-ods-label">
            {L(
              "Zu diesem Auftrag liegt kein Beschaffungsbedarf vor.",
              "This order has no recorded purchasing demand.",
            )}
          </p>
        ))}
      {(status.error || purchasing === "read" || purchasing === "write") && (
        <div className="work-inline">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={status.loading}
            onClick={status.refresh}
          >
            {L("Beschaffungsstatus aktualisieren", "Refresh purchasing status")}
          </Button>
        </div>
      )}
    </section>
  );
}

export function OrderProcurementAction({
  path,
  view,
  selectedLine,
  purchaseQueue,
  onBooked,
}: {
  path: string;
  view: SalesProcurementView | null;
  selectedLine?: string;
  purchaseQueue?: string;
  onBooked: () => void;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [dialogLines, setDialogLines] = useState<readonly Line[]>([]);
  const eligible = view?.canWrite
    ? view.lines.filter(({ reason }) => reason === "eligible")
    : [];
  const title = L("Bestellung vorbereiten", "Prepare purchase order");
  return (
    <>
      {eligible.length > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setDialogLines(eligible)}
        >
          {title}
        </Button>
      )}
      {dialogLines.length > 0 && (
        <ProcurementDialog
          path={path}
          title={title}
          lines={dialogLines}
          selectedLine={selectedLine}
          purchaseQueue={purchaseQueue}
          onClose={() => setDialogLines([])}
          onBooked={onBooked}
          L={L}
          locale={locale}
        />
      )}
    </>
  );
}

function ProcurementDialog({
  path,
  title,
  lines,
  selectedLine,
  purchaseQueue,
  onClose,
  onBooked,
  L,
  locale,
}: {
  path: string;
  title: string;
  lines: readonly Line[];
  selectedLine?: string;
  purchaseQueue?: string;
  onClose: () => void;
  onBooked: () => void;
  L: Localize;
  locale: "de" | "en";
}) {
  const lineInput = useId();
  const sourceInput = useId();
  const [lineId, setLineId] = useState(
    () =>
      lines.find(({ lineId }) => lineId === selectedLine)?.lineId ??
      lines[0]?.lineId ??
      "",
  );
  const [selectedHash, setSelectedHash] = useState("");
  const approvalPath = lineId ? `${path}/${lineId}` : null;
  const optionsPath = approvalPath ? `${approvalPath}/options` : null;
  const preview = useResource<SalesProcurementOptions>(optionsPath);
  const detail =
    preview.path === optionsPath && !preview.loading ? preview.data : null;
  const source = detail?.options.find(
    (option) => option.approvalHash === selectedHash,
  );
  const loading =
    preview.loading || (!detail && preview.errorPath !== optionsPath);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SalesProcurementReference | null>(
    null,
  );
  const submitting = useRef(false);
  const request = useRef<SalesProcurementRequest | null>(null);

  function reload() {
    setSelectedHash("");
    setStale(false);
    setError(null);
    request.current = null;
    preview.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!approvalPath || submitting.current || stale) return;
    if (!uncertain) {
      if (!source) return;
      request.current = {
        requestId: crypto.randomUUID(),
        approvalHash: source.approvalHash,
        sourceId: source.sourceId,
        unitCode: source.unitCode,
      };
    }
    const input = request.current;
    if (!input) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await api<unknown>(approvalPath, {
        method: "POST",
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(20_000),
      });
      const confirmed = salesProcurementReference.parse(result);
      if (confirmed.lineId !== lineId)
        throw new Error("Unexpected purchasing receipt");
      setReceipt(confirmed);
      setUncertain(false);
      onBooked();
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status >= 500) {
        setUncertain(true);
        setError(
          L(
            "Der Übergabestatus ist ungeklärt. Sende dieselbe Anfrage erneut, um die Übergabe zu prüfen.",
            "The handoff status is unknown. Retry the same request to check the handoff.",
          ),
        );
      } else {
        setUncertain(false);
        if (failure.status === 409) {
          setStale(true);
          setError(
            L(
              "Bedarf oder Bezugsquelle haben sich geändert. Prüfe die Übergabe erneut.",
              "Demand or the source has changed. Review the handoff again.",
            ),
          );
        } else {
          setError(
            L(
              "Die Übergabe konnte nicht bestätigt werden. Prüfe den Auftrag und deine Einkaufsrechte.",
              "The handoff could not be confirmed. Check the order and your Purchasing permissions.",
            ),
          );
        }
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  function dismiss() {
    if (!submitting.current && !uncertain) onClose();
  }

  const destination = detail?.destination;
  const destinationKinds = {
    delivery: L("Lieferung", "Delivery"),
    pickup: L("Abholung", "Pickup"),
    service: L("Dienstleistung", "Service"),
  };
  return (
    <Modal title={title} onClose={dismiss}>
      {receipt ? (
        <div className="work-stack">
          <Alert kind="success">
            {L(
              "Bestellentwurf wurde angelegt.",
              "Purchase order draft created.",
            )}
          </Alert>
          <PurchaseReference
            reference={receipt}
            purchaseQueue={purchaseQueue}
            locale={locale}
            L={L}
          />
          <div className="work-inline">
            <Button type="button" variant="outline" onClick={dismiss}>
              {L("Schließen", "Close")}
            </Button>
          </div>
        </div>
      ) : (
        <form className="work-stack min-w-0" onSubmit={submit}>
          <div className="work-stack min-w-0">
            <label htmlFor={lineInput}>
              {L("Auftragsposition", "Order line")}
            </label>
            <select
              className="input min-w-0 max-w-full"
              id={lineInput}
              value={lineId}
              disabled={pending || uncertain}
              onChange={(event) => {
                setLineId(event.currentTarget.value);
                reload();
              }}
            >
              {lines.map((line) => (
                <option key={line.lineId} value={line.lineId}>
                  {line.label}
                </option>
              ))}
            </select>
          </div>
          {loading && (
            <Loading
              label={L(
                "Bezugsquellen werden geprüft …",
                "Checking purchasing sources…",
              )}
            />
          )}
          {preview.errorPath === optionsPath && preview.error && (
            <Alert kind="error">
              {L(
                "Bezugsquellen konnten nicht geladen werden. Prüfe Bedarf und Berechtigungen.",
                "Purchasing sources could not be loaded. Check demand and permissions.",
              )}
            </Alert>
          )}
          {detail && (
            <>
              <dl className="record-detail">
                <div>
                  <dt>{L("Beschaffungsbedarf", "Purchasing demand")}</dt>
                  <dd>{quantity(detail.quantity, detail.unit, locale)}</dd>
                </div>
                <div>
                  <dt>{L("Wareneingangslager", "Receiving warehouse")}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {detail.warehouse}
                  </dd>
                </div>
                {destination && (
                  <div>
                    <dt>{L("Lieferziel des Auftrags", "Order destination")}</dt>
                    <dd>
                      {destinationKinds[destination.kind]} ·{" "}
                      {destination.country}
                    </dd>
                  </div>
                )}
              </dl>
              {detail.options.length === 0 ? (
                <Alert>
                  {L(
                    "Für diese Menge ist keine aktive Bezugsquelle mit passender Einkaufseinheit und gültigem Preis verfügbar.",
                    "No active source has a matching purchase unit and valid price for this quantity.",
                  )}
                </Alert>
              ) : (
                <div className="work-stack min-w-0">
                  <label htmlFor={sourceInput}>
                    {L("Bezugsquelle", "Purchasing source")}
                  </label>
                  <select
                    className="input min-w-0 max-w-full"
                    id={sourceInput}
                    value={selectedHash}
                    disabled={pending || uncertain || stale}
                    onChange={(event) =>
                      setSelectedHash(event.currentTarget.value)
                    }
                    required
                  >
                    <option value="">
                      {L("Bezugsquelle wählen", "Choose a source")}
                    </option>
                    {detail.options.map((option) => (
                      <option
                        key={option.approvalHash}
                        value={option.approvalHash}
                      >
                        {option.supplierName} ·{" "}
                        {quantity(option.quantity, option.unitCode, locale)} ·{" "}
                        {option.unitNet} {option.currency}{" "}
                        {L("netto je Einheit", "net per unit")}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          {error && <Alert kind="error">{error}</Alert>}
          <div className="work-inline">
            {(stale || preview.errorPath === optionsPath) && (
              <Button type="button" onClick={reload}>
                {L("Übergabe erneut prüfen", "Review handoff again")}
              </Button>
            )}
            {!stale && (
              <Button
                type="submit"
                disabled={pending || (!source && !uncertain)}
              >
                {uncertain
                  ? L("Dieselbe Anfrage erneut senden", "Retry same request")
                  : L("Übergabe bestätigen", "Confirm handoff")}
              </Button>
            )}
            {!uncertain && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={dismiss}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
