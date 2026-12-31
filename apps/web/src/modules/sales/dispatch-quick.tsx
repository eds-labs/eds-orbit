"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import type { DispatchWorkspaceProps } from "@/platform/shell/types";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import type {
  SalesDispatchDetail,
  SalesDispatchRow,
} from "../../../../../packages/schemas/src/sales-dispatch-workspace";
import type { SalesInvoiceDraftContext } from "../../../../../packages/schemas/src/sales-invoice-draft";
import type { SalesShippingReadinessReason } from "../../../../../packages/schemas/src/sales-shipping-readiness";
import {
  dispatchQuickComponentIds,
  dispatchQuickStandardLayout,
  dispatchQuickStudioView,
} from "../../../../../packages/studio/src/logistics-dispatch";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { deliveryBillingState } from "./billing-header";
import { DeliveryAssistantAction } from "./delivery-assistant";
import { WorkflowStartAction } from "./erp-workflows/start";
import { deliveryRecordHref } from "./delivery-record";
import { useSalesDocumentOutput, useSalesDocumentPdf } from "./document-output";
import { SalesDocumentPdfAction, SalesDocumentPdfViewer } from "./document-pdf";
import { InvoiceDraftRecord } from "./invoice-draft";
import { invoiceRecordHref } from "./invoice-record";
import { shippingReadinessReasonLabels } from "./order-shipping-readiness";
import { displaySalesQuantity } from "./sales-position-values";
import { useSourceInvoices } from "./source-invoices";

const statusLabels = {
  ready: ["Versandbereit", "Ready to ship", "success"],
  partial: ["Teilweise lieferbar", "Partially fulfillable", "blue"],
  blocked: ["Blockiert", "Blocked", "warning"],
  processing: ["In Bearbeitung", "In progress", "blue"],
  shipped: ["Versendet", "Shipped", "success"],
} as const satisfies Record<
  SalesDispatchRow["status"],
  [string, string, "blue" | "warning" | "success"]
>;

const shipmentLabels = {
  none: ["–", "–"],
  pending: ["Übergabe ausstehend", "Handover pending"],
  partial: ["Teilweise versendet", "Partially shipped"],
  shipped: ["Versendet", "Shipped"],
  unknown: ["Übergabe unklar", "Handover unclear"],
} as const satisfies Record<
  SalesDispatchRow["shipmentState"],
  [string, string]
>;

const parcelLabels: Record<string, readonly [string, string]> = {
  pending: ["Vorbereitet", "Prepared"],
  label_created: ["Etikett erstellt", "Label created"],
  in_transit: ["Unterwegs", "In transit"],
  out_for_delivery: ["In Zustellung", "Out for delivery"],
  delivered: ["Zugestellt", "Delivered"],
};

const local = (locale: Locale, labels: readonly [string, string]) =>
  labels[locale === "de" ? 0 : 1];

export function dispatchDate(
  value: string | null | undefined,
  locale: Locale,
  format?: string,
) {
  if (!value) return "–";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: format === "short" || format === "long" ? format : "medium",
    timeZone: "UTC",
  }).format(new Date(value + "T00:00:00Z"));
}

export function shipmentProgress(
  state: SalesDispatchRow["shipmentState"],
  locale: Locale,
) {
  return local(locale, shipmentLabels[state]);
}

export function DispatchStatus({
  row,
  locale,
}: {
  row: SalesDispatchRow;
  locale: Locale;
}) {
  const [de, en, tone] = statusLabels[row.status];
  return <Badge tone={tone}>{local(locale, [de, en])}</Badge>;
}

export function DispatchReasons({
  reasons,
  locale,
}: {
  reasons: readonly SalesShippingReadinessReason[];
  locale: Locale;
}) {
  if (!reasons.length) return null;
  return (
    <ul
      className="list-disc space-y-ods-4 ps-ods-20 text-ods-label"
      aria-label={locale === "de" ? "Versandhinweise" : "Dispatch notices"}
    >
      {reasons.map((reason) => (
        <li key={reason}>
          {local(locale, shippingReadinessReasonLabels[reason])}
        </li>
      ))}
    </ul>
  );
}

export function DispatchQuickRecord({
  id,
  version,
  returnTo,
  close,
  onChanged,
  prepareShipment,
}: {
  id: string;
  version: number;
  returnTo: string;
  close: () => void;
  onChanged: () => void;
} & DispatchWorkspaceProps) {
  const { project, locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const { hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const [bookedId, setBookedId] = useState<string>();
  const path = `${financePath(project.id)}/sales/dispatch-workspace/${id}`;
  const resource = useResource<SalesDispatchDetail>(path);
  const studio = useErpStudioLayout(
    project.id,
    true,
    dispatchQuickStudioView,
    locale,
    dispatchQuickStandardLayout,
  );
  const [previous, setPrevious] = useState<SalesDispatchDetail>();
  const lastVersion = useRef(version);
  useEffect(() => {
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    resource.refresh();
  }, [version, resource.refresh]);
  useEffect(() => {
    if (resource.path === path && resource.data) setPrevious(resource.data);
  }, [resource.path, resource.data, path]);

  const record =
    resource.path === path && resource.data ? resource.data : previous;
  const row = record?.row;
  const layout = studio.layout ?? dispatchQuickStandardLayout(locale);
  const recordHref = hrefOf("sales-record");
  const orderHref = `${recordHref}?${new URLSearchParams({ kind: "order", id })}`;
  const canBook =
    record?.canBookDelivery ??
    Boolean(
      row &&
      (row.activePick ||
        row.readiness === "ready" ||
        row.readiness === "partial" ||
        row.status === "ready" ||
        row.status === "partial"),
    );
  const reasons = row?.reasons ?? [];
  const allocation = reasons.some(
    (reason) =>
      reason === "NO_RESERVATIONS" ||
      reason === "RESERVATION_UNAVAILABLE" ||
      reason === "PARTIAL_DELIVERY_DISABLED",
  );
  const values: Record<string, ReactNode> = row
    ? {
        customerName: row.customerName,
        status: <DispatchStatus row={row} locale={locale} />,
        deliveryDate: dispatchDate(row.deliveryDate, locale),
        shippingMethod: row.shippingMethod?.name ?? "–",
        shipmentState: shipmentProgress(row.shipmentState, locale),
      }
    : {};
  const error = resource.errorPath === path ? resource.error : null;

  return (
    <section className="work-stack min-w-0" data-testid="dispatch-quick">
      <div className="flex flex-wrap items-center justify-between gap-ods-8">
        <h2 className="min-w-0 [overflow-wrap:anywhere]">
          {row?.orderReference ??
            L("Versand-Schnellansicht", "Dispatch quick view")}
        </h2>
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          {L("Schnellansicht schließen", "Close quick view")}
        </Button>
      </div>
      {error ? (
        <ResourceError error={error} retry={resource.refresh} />
      ) : !row || !record ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap items-start gap-ods-8">
            <DeliveryAssistantAction
              orderId={id}
              eligible={canBook}
              canWrite={write}
              dispatch
              continuePick={row.activePick}
              onBooked={({ booking }) => setBookedId(booking.id)}
              onChange={onChanged}
            />
            <WorkflowStartAction
              canWrite={write}
              orders={[{ id, label: row.orderReference }]}
            />
            <Button asChild size="sm" variant="outline">
              <AppLink href={orderHref}>
                {L("Auftrag öffnen", "Open order")}
              </AppLink>
            </Button>
            {allocation && write && (
              <Button asChild size="sm" variant="outline">
                <AppLink href={hrefOf("sales-backlog")}>
                  {L("Rückstand zuteilen", "Allocate backlog")}
                </AppLink>
              </Button>
            )}
            <ErpStudioLayoutTools
              projectId={project.id}
              viewKey={dispatchQuickStudioView.key}
              locale={locale}
              returnTo={returnTo}
              active={studio.active}
            />
          </div>
          <StudioLayoutRuntime
            layout={layout}
            view={dispatchQuickStudioView}
            locale={locale}
            mode="view"
            canRead={() => true}
            canWrite={() => false}
            retainPanels
            renderField={(_node, field) => (
              <div className="min-w-0">
                <p className="text-ods-label text-ods-muted-text">
                  {field.label[locale]}
                </p>
                <div className="[overflow-wrap:anywhere]">
                  {values[field.binding] ?? "–"}
                </div>
              </div>
            )}
            renderComponent={(_node, component) => {
              switch (component.id) {
                case dispatchQuickComponentIds.reasons:
                  return <DispatchReasons reasons={reasons} locale={locale} />;
                case dispatchQuickComponentIds.positions:
                  return (
                    <DispatchLines
                      lines={record.lines}
                      picking={row.activePick}
                      locale={locale}
                    />
                  );
              }
              return null;
            }}
          />
          <DispatchDocuments
            deliveries={record.deliveries}
            order={{ id, label: row.orderReference }}
            canWrite={write}
            bookedId={bookedId}
            returnTo={returnTo}
            prepareShipment={prepareShipment}
            onChanged={onChanged}
          />
        </>
      )}
    </section>
  );
}

function DispatchLines({
  lines,
  picking,
  locale,
}: {
  lines: SalesDispatchDetail["lines"];
  picking: boolean;
  locale: Locale;
}) {
  if (!lines.length) return null;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const heading = L("Lieferpositionen", "Delivery positions");
  const quantities = [
    "outstanding",
    "reserved",
    picking ? "picked" : "ready",
    "delivered",
    "shipped",
  ] as const;
  const labels = {
    outstanding: L("Offen", "Outstanding"),
    reserved: L("Reserviert", "Reserved"),
    ready: L("Versandbereit", "Ready"),
    picked: L("Kommissioniert", "Picked"),
    delivered: L("Gebucht", "Booked"),
    shipped: L("Versendet", "Shipped"),
  };
  return (
    <section className="work-stack min-w-0">
      <h3>{heading}</h3>
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={heading}
        tabIndex={0}
      >
        <table className="w-full border-collapse text-ods-label" aria-label={heading}>
          <thead>
            <tr>
              <th scope="col" className="p-ods-8 text-start">
                {L("Position", "Position")}
              </th>
              {quantities.map((key) => (
                <th scope="col" className="p-ods-8 text-end" key={key}>
                  {labels[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.lineId} className="border-t">
                <th scope="row" className="p-ods-8 text-start">
                  {line.description}
                </th>
                {quantities.map((key) => (
                  <td className="whitespace-nowrap p-ods-8 text-end" key={key}>
                    {key === "shipped" && line.shippedBase
                      ? `${displaySalesQuantity(line.shippedBase.quantity, locale)}${line.shippedBase.unit ? " " + line.shippedBase.unit : ""}`
                      : line[key] == null
                        ? key === "picked"
                          ? "–"
                          : L("Unklar", "Unknown")
                        : `${displaySalesQuantity(line[key], locale)}${line.unit ? " " + line.unit : ""}`}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Delivery = SalesDispatchDetail["deliveries"][number];

function DispatchDocuments({
  deliveries,
  order,
  canWrite,
  bookedId,
  returnTo,
  prepareShipment,
  onChanged,
}: {
  deliveries: Delivery[];
  order: { id: string; label: string };
  canWrite: boolean;
  bookedId?: string;
  returnTo: string;
  onChanged: () => void;
} & DispatchWorkspaceProps) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [selection, setSelection] = useState<{
    bookedId?: string;
    activeId: string;
  }>();
  const active =
    deliveries.find(
      ({ id }) =>
        selection?.bookedId === bookedId && selection?.activeId === id,
    ) ??
    deliveries.find(({ id }) => id === bookedId) ??
    deliveries[0];
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L(
        "Lieferscheine und Sendungen",
        "Delivery notes and shipments",
      )}
    >
      <h3>
        {L("Lieferscheine und Sendungen", "Delivery notes and shipments")}
      </h3>
      {active ? (
        <>
          {deliveries.length > 1 && (
            <label className="grid gap-ods-4">
              {L("Lieferschein", "Delivery note")}
              <Select
                density="compact"
                value={active.id}
                onChange={(event) => {
                  const activeId = event.currentTarget.value;
                  requestRecordNavigation(
                    () => setSelection({ bookedId, activeId }),
                    "in-place",
                  );
                }}
              >
                {deliveries.map(({ id, reference, deliveredOn }) => (
                  <option key={id} value={id}>
                    {reference} · {dispatchDate(deliveredOn, locale)}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <DispatchDelivery
            key={active.id}
            delivery={active}
            order={order}
            canWrite={canWrite}
            returnTo={returnTo}
            prepareShipment={prepareShipment}
            onChanged={onChanged}
            booked={active.id === bookedId}
          />
        </>
      ) : (
        <Empty
          title={L("Noch kein Lieferschein vorhanden", "No delivery note yet")}
        />
      )}
    </section>
  );
}

function DispatchDelivery({
  delivery,
  order,
  canWrite,
  returnTo,
  prepareShipment: PrepareShipment,
  onChanged,
  booked,
}: {
  delivery: Delivery;
  order: { id: string; label: string };
  canWrite: boolean;
  returnTo: string;
  onChanged: () => void;
  booked: boolean;
} & DispatchWorkspaceProps) {
  const { locale } = useWorkspace();
  const { features, hrefOf } = useShell();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const recordHref = hrefOf("sales-record");
  const output = useSalesDocumentOutput("delivery", delivery.id);
  const pdf = useSalesDocumentPdf(output);
  return (
    <div className="work-stack min-w-0">
      <p className="text-ods-label">
        <strong>{delivery.reference}</strong> ·{" "}
        {dispatchDate(delivery.deliveredOn, locale)}
      </p>
      {booked && (
        <Alert kind="success">
          {L("Lieferung gebucht.", "Delivery booked.")}
        </Alert>
      )}
      <div className="flex flex-wrap gap-ods-8">
        <Button asChild size="sm" variant="outline">
          <AppLink href={deliveryRecordHref(recordHref, delivery.id)}>
            {L("Lieferschein öffnen", "Open delivery note")}
          </AppLink>
        </Button>
        <WorkflowStartAction
          canWrite={canWrite}
          orders={[order]}
          delivery={{ id: delivery.id, label: delivery.reference }}
        />
        <SalesDocumentPdfAction pdf={pdf} variant="outline" />
        <SalesDocumentPdfAction pdf={pdf} intent="print" variant="outline" />
      </div>
      <SalesDocumentPdfViewer pdf={pdf} />
      <DispatchInvoice deliveryId={delivery.id} />
      {!features?.shipmentWorkflow && delivery.shipments.length > 0 && (
        <ul className="grid gap-ods-4">
          {delivery.shipments.map(({ id, status }, index) => (
            <li key={id} className="flex flex-wrap items-center gap-ods-8">
              <AppLink
                className="text-link"
                href={`${hrefOf("logistics")}?${new URLSearchParams({ view: "shipments", shipment: id, dispatchReturn: returnTo })}`}
              >
                {L(`Sendung ${index + 1} öffnen`, `Open shipment ${index + 1}`)}
              </AppLink>
              <Badge>
                {local(
                  locale,
                  parcelLabels[status] ?? ["Status unklar", "Status unknown"],
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <PrepareShipment
        deliveryId={delivery.id}
        reference={delivery.reference}
        onChanged={onChanged}
      />
    </div>
  );
}

function DispatchInvoice({ deliveryId }: { deliveryId: string }) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const recordHref = hrefOf("sales-record");
  const context = useResource<SalesInvoiceDraftContext>(
    write
      ? `${financePath(project.id)}/sales/deliveries/${deliveryId}/invoice-draft-context`
      : null,
  );
  const sourceInvoices = useSourceInvoices({ deliveryId });
  const [editor, setEditor] = useState<{ id?: string }>();
  const billing = deliveryBillingState({ id: deliveryId }, write, context.data);
  const drafts =
    sourceInvoices.items?.filter(
      ({ documentStatus }) => documentStatus === "draft",
    ) ?? [];
  const issued =
    sourceInvoices.items?.filter(
      ({ documentStatus }) => documentStatus === "issued",
    ) ?? [];
  const canCreate =
    write &&
    sourceInvoices.items &&
    !drafts.length &&
    (billing === "open" || billing === "partial");
  const refresh = () => {
    sourceInvoices.refresh();
    context.refresh();
  };
  return (
    <div className="work-stack">
      <div className="flex flex-wrap gap-ods-8">
        {write &&
          drafts.map(({ id, reference }) => (
            <Button
              type="button"
              key={id}
              size="sm"
              variant="outline"
              onClick={() =>
                requestRecordNavigation(() => setEditor({ id }), "in-place")
              }
            >
              {L("Rechnungsentwurf öffnen", "Open invoice draft")} · {reference}
            </Button>
          ))}
        {canCreate && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditor({})}
          >
            {L("Rechnungsentwurf erstellen", "Create invoice draft")}
          </Button>
        )}
        {issued.map(({ id, reference }) => (
          <Button asChild key={id} size="sm" variant="outline">
            <AppLink href={invoiceRecordHref(recordHref, id)}>
              {L("Rechnung öffnen", "Open invoice")} · {reference}
            </AppLink>
          </Button>
        ))}
      </div>
      {billing === "historical" && (
        <p className="text-ods-label">
          {L(
            "Historische Rechnungsmengen in Finance klären.",
            "Review historical invoice quantities in Finance.",
          )}
        </p>
      )}
      {sourceInvoices.error && (
        <ResourceError
          error={sourceInvoices.error}
          retry={sourceInvoices.refresh}
        />
      )}
      {context.error && !sourceInvoices.error && (
        <ResourceError error={context.error} retry={context.refresh} />
      )}
      {write && editor && (
        <div className="panel work-stack min-w-0">
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                requestRecordNavigation(() => setEditor(undefined), "in-place")
              }
            >
              {L("Rechnungsentwurf schließen", "Close invoice draft")}
            </Button>
          </div>
          <InvoiceDraftRecord
            key={editor.id ?? "new"}
            {...editor}
            deliveryId={deliveryId}
            mode="quick"
            allowed
            draftOnly
            onSaved={refresh}
            onDiscarded={() => {
              setEditor(undefined);
              refresh();
            }}
          />
        </div>
      )}
    </div>
  );
}
