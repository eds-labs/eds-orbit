"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  salesServiceProofInput,
  type SalesServiceProof,
  type SalesServiceProofInput,
  type SalesServiceProofs,
} from "../../../../../packages/schemas/src/sales-service-proof";
import { financePath, salesOrdersResume } from "./api";
import { invoiceRecordHref, newServiceInvoiceDraftHref } from "./invoice-record";
import { useSourceInvoices } from "./source-invoices";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  parsePositionQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import { useWorkDraft } from "./work-tabs";

export function useOrderServiceProofs(orderId: string, enabled: boolean) {
  const { project } = useWorkspace();
  const path = `${financePath(project.id)}/sales/orders/${orderId}/service-proofs`;
  const resource = useResource<SalesServiceProofs>(enabled ? path : null);
  return {
    path,
    data: resource.path === path && !resource.loading ? resource.data : null,
    error: resource.errorPath === path ? resource.error : null,
    refresh: resource.refresh,
  };
}

type ServiceResource = ReturnType<typeof useOrderServiceProofs>;
const quantityText = (value: SalesQuantity, unit: string, locale: Locale) =>
  `${displaySalesQuantity(value, locale)} ${unit}`;

export function OrderServiceProofs({
  resource,
  allowDraft,
  resumeOrders,
}: {
  resource: ServiceResource;
  allowDraft: boolean;
  resumeOrders: boolean;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Leistungsnachweise", "Service proofs");
  const data = resource.data;
  const orderId = data?.proofs[0]?.orderId;
  const { items: invoices } = useSourceInvoices(orderId ? { orderId } : null);
  const linksByProof = new Map<string, NonNullable<typeof invoices>>();
  for (const invoice of invoices ?? []) {
    for (const reference of invoice.serviceProofReferences ?? []) {
      const existing = linksByProof.get(reference);
      if (existing) existing.push(invoice);
      else linksByProof.set(reference, [invoice]);
    }
  }
  const lines = new Map(data?.lines.map((line) => [line.lineId, line]));
  const day = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <section
      className="work-stack min-w-0"
      aria-label={title}
      data-testid="sales-order-service-proofs"
    >
      {resource.error ? (
        <Alert kind="error">
          <p>
            {L(
              "Leistungsnachweise konnten nicht geladen werden.",
              "Service proofs could not be loaded.",
            )}
          </p>
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={resource.refresh}
          >
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      ) : !data ? (
        <Loading
          label={L(
            "Leistungsnachweise werden geladen …",
            "Loading service proofs…",
          )}
        />
      ) : (
        <>
          {data.lines.length > 0 && (
            <div
              className="table-wrap max-w-full"
              role="region"
              aria-label={L("Leistungspositionen", "Service lines")}
              tabIndex={0}
            >
              <table className="table-plain-head">
                <thead>
                  <tr>
                    <th scope="col">
                      {L("Leistungsposition", "Service line")}
                    </th>
                    <th scope="col">{L("Bestellt", "Ordered")}</th>
                    <th scope="col">{L("Erbracht", "Performed")}</th>
                    <th scope="col">
                      {L("Noch zu erbringen", "Remaining to perform")}
                    </th>
                    <th scope="col">{L("Abgerechnet", "Invoiced")}</th>
                    <th scope="col">{L("Storniert", "Canceled")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lines.map((line) => (
                    <tr key={line.lineId}>
                      <th scope="row" className="[overflow-wrap:anywhere]">
                        {line.description}
                      </th>
                      {[
                        line.ordered,
                        line.performed,
                        line.availableToPerform,
                        line.invoiced,
                        line.canceled,
                      ].map((value, index) => (
                        <td
                          key={index}
                          className="whitespace-nowrap tabular-nums"
                        >
                          {quantityText(value, line.unitCode, locale)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.proofs.length === 0 ? (
            <Empty
              title={L(
                "Noch keine Leistung erfasst",
                "No service recorded yet",
              )}
            />
          ) : (
            <div
              className="table-wrap max-w-full"
              role="region"
              aria-label={L(
                "Erfasste Leistungsmengen",
                "Recorded service quantities",
              )}
              tabIndex={0}
            >
              <table className="table-plain-head">
                <thead>
                  <tr>
                    <th scope="col">
                      {L(
                        "Nachweis und Auftragsposition",
                        "Proof and order line",
                      )}
                    </th>
                    <th scope="col">{L("Leistungsdatum", "Performed on")}</th>
                    <th scope="col">{L("Erbracht", "Performed")}</th>
                    <th scope="col">{L("Abgerechnet", "Invoiced")}</th>
                    <th scope="col">
                      {L("Abrechenbar", "Available to invoice")}
                    </th>
                    <th scope="col">{L("Abrechnung", "Billing")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.proofs.map((proof) => (
                    <tr key={proof.id} data-service-proof-id={proof.id}>
                      <th scope="row" className="[overflow-wrap:anywhere]">
                        {proof.reference}
                        <span className="muted block text-ods-label">
                          {lines.get(proof.orderLineId)?.description ??
                            proof.orderLineId}
                          {" · "}
                          {L("Revision", "Revision")} {proof.orderRevision}
                        </span>
                      </th>
                      <td>
                        <time dateTime={proof.performedOn}>
                          {day.format(new Date(proof.performedOn))}
                        </time>
                      </td>
                      <td className="whitespace-nowrap tabular-nums">
                        {quantityText(proof.quantity, proof.unitCode, locale)}
                      </td>
                      <td className="whitespace-nowrap tabular-nums">
                        {quantityText(proof.invoiced, proof.unitCode, locale)}
                      </td>
                      <td className="whitespace-nowrap tabular-nums">
                        {quantityText(
                          proof.availableToInvoice,
                          proof.unitCode,
                          locale,
                        )}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-ods-8">
                          {(linksByProof.get(proof.reference) ?? []).map((invoice) => {
                            const base = hrefOf("sales-record");
                            const context = new URLSearchParams({
                              order: proof.orderId,
                              ...(resumeOrders && { [salesOrdersResume]: "1" }),
                            });
                            const draft = invoice.documentStatus === "draft";
                            const href = draft
                              ? `${base}?kind=invoice&mode=draft&id=${invoice.id}&${context}`
                              : `${invoiceRecordHref(base, invoice.id)}&${context}`;
                            return (
                              <Button asChild size="sm" variant="outline" key={invoice.id}>
                                <AppLink href={href}>
                                  {draft
                                    ? L("Entwurf öffnen", "Open draft")
                                    : L("Rechnung öffnen", "Open invoice")}
                                  {" · "}{invoice.reference}
                                </AppLink>
                              </Button>
                            );
                          })}
                          {allowDraft && hasSalesQuantity(proof.availableToInvoice) && (
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
                            >
                              <AppLink
                                href={newServiceInvoiceDraftHref(
                                  hrefOf("sales-record"),
                                  proof.id,
                                  proof.orderId,
                                  resumeOrders,
                                )}
                                aria-label={L(
                                  `Rechnungsentwurf für ${proof.reference} erstellen`,
                                  `Create invoice draft for ${proof.reference}`,
                                )}
                              >
                                {L(
                                  "Rechnungsentwurf erstellen",
                                  "Create invoice draft",
                                )}
                              </AppLink>
                            </Button>
                          )}
                          {!hasSalesQuantity(proof.availableToInvoice) && (
                            <span className="muted text-ods-label">
                              {L("Vollständig berechnet", "Fully invoiced")}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function OrderServiceRecording({
  open,
  setOpen,
  orderId,
  resource,
  canWrite,
  onRecorded,
}: {
  orderId: string;
  resource: ServiceResource;
  canWrite: boolean;
  onRecorded: () => void;
  open: boolean;
  setOpen: (next: boolean) => void;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Leistung erfassen", "Record service");
  const [attempt, setAttempt] = useWorkDraft<SalesServiceProofInput | null>(
    `order-service-proof:${orderId}`,
    "attempt",
    null,
  );
  const [lineId, setLineId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [performedOn, setPerformedOn] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const availableLines =
    resource.data?.lines.filter(({ availableToPerform }) =>
      hasSalesQuantity(availableToPerform),
    ) ?? [];
  const selectedLine = availableLines.find((line) => line.lineId === lineId);
  const attemptLine = resource.data?.lines.find(
    (line) => line.lineId === attempt?.lineId,
  );
  const canStart = Boolean(resource.data?.canRecord && availableLines.length);

  if (!canWrite || (!open && !attempt && !canStart)) return null;

  function close() {
    if (!lock.current) setOpen(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    let input = attempt;
    if (!input) {
      const parsed = salesServiceProofInput.safeParse({
        requestId: crypto.randomUUID(),
        lineId,
        performedOn,
        quantity: parsePositionQuantity(quantity),
      });
      if (
        !canStart ||
        !selectedLine ||
        !parsed.success ||
        compareSalesQuantities(
          parsed.data.quantity,
          selectedLine.availableToPerform,
        ) > 0
      ) {
        setError(
          L(
            "Prüfe Leistungsposition, Datum und noch verfügbare Menge.",
            "Check the service line, date and remaining quantity.",
          ),
        );
        return;
      }
      input = parsed.data;
      setAttempt(input);
    }
    lock.current = true;
    setPending(true);
    setError(undefined);
    try {
      await post<SalesServiceProof>(resource.path, input);
      setAttempt(null);
      setOpen(false);
      onRecorded();
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status >= 500) {
        setError(
          L(
            "Die Erfassung konnte nicht bestätigt werden. Wiederhole denselben Vorgang.",
            "The recording could not be confirmed. Retry the same operation.",
          ),
        );
      } else {
        setAttempt(null);
        setError(
          [401, 403, 404].includes(failure.status)
            ? L(
                "Die Leistungserfassung ist für dich derzeit nicht verfügbar.",
                "Service recording is currently unavailable to you.",
              )
            : L(
                "Die Leistung konnte nicht erfasst werden. Prüfe das Datum und die verfügbare Menge.",
                "The service could not be recorded. Check the date and available quantity.",
              ),
        );
        resource.refresh();
      }
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
        onClick={() => {
          if (!attempt) {
            setLineId(
              availableLines.length === 1 ? availableLines[0]!.lineId : "",
            );
            setQuantity("");
            setPerformedOn("");
          }
          setError(undefined);
          setOpen(true);
        }}
      >
        {title}
      </Button>
      {!open && attempt && (
        <span role="status">
          {L(
            "Leistungserfassung noch unbestätigt",
            "Service recording unconfirmed",
          )}
        </span>
      )}
      {open && (
        <Modal title={title} onClose={close}>
          <form
            onSubmit={submit}
            className="work-stack"
            data-testid="sales-order-record-service"
          >
            {error && <Alert kind="error">{error}</Alert>}
            {attempt ? (
              <p className="min-w-0 [overflow-wrap:anywhere]">
                {attemptLine?.description ?? attempt.lineId}
                {" · "}
                {quantityText(
                  attempt.quantity,
                  attemptLine?.unitCode ?? "",
                  locale,
                )}
                {" · "}
                <time dateTime={attempt.performedOn}>
                  {attempt.performedOn}
                </time>
              </p>
            ) : (
              <>
                <label>
                  {L("Leistungsposition", "Service line")}
                  <select
                    className="input"
                    name="lineId"
                    value={lineId}
                    required
                    onChange={(event) => {
                      setLineId(event.currentTarget.value);
                      setQuantity("");
                    }}
                  >
                    <option value="">
                      {L("Position wählen", "Select line")}
                    </option>
                    {availableLines.map((line) => (
                      <option key={line.lineId} value={line.lineId}>
                        {line.description} · {line.unitCode}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {L("Erbrachte Menge", "Performed quantity")}
                  <Input
                    name="quantity"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(event) => setQuantity(event.currentTarget.value)}
                    required
                  />
                </label>
                {selectedLine && (
                  <p className="muted text-ods-label">
                    {L("Noch zu erbringen", "Remaining to perform")} ·{" "}
                    {quantityText(
                      selectedLine.availableToPerform,
                      selectedLine.unitCode,
                      locale,
                    )}
                  </p>
                )}
                <label>
                  {L("Leistungsdatum", "Performed on")}
                  <Input
                    name="performedOn"
                    type="date"
                    value={performedOn}
                    onChange={(event) =>
                      setPerformedOn(event.currentTarget.value)
                    }
                    required
                  />
                </label>
              </>
            )}
            <div className="flex flex-wrap justify-end gap-ods-8">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={close}
              >
                {L("Schließen", "Close")}
              </Button>
              <Button
                type="submit"
                disabled={pending || (!attempt && !canStart)}
              >
                {pending
                  ? L("Erfassung läuft …", "Recording…")
                  : attempt
                    ? L("Erfassung erneut versuchen", "Retry service recording")
                    : L(
                        "Leistungserfassung bestätigen",
                        "Confirm service recording",
                      )}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
