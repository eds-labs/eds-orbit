"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import {
  BackToCustomerSales,
  CustomerSalesDocumentLink,
} from "@/platform/ui/partner-sales-navigation";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import {
  salesDeliveryComponentIds,
  salesDeliveryDetailStandardLayout,
  salesDeliveryDetailStudioView,
  salesDeliveryFieldIds,
  salesDeliveryQuickStandardLayout,
  salesDeliveryQuickStudioView,
} from "../../../../../packages/studio/src/sales-deliveries";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import { formattedSalesDocumentAddress } from "../../../../../packages/schemas/src/sales-document-addresses";
import type { SalesDeliveryKind } from "../../../../../packages/schemas/src/sales-delivery-list";
import type { SalesInvoiceDraftContext } from "../../../../../packages/schemas/src/sales-invoice-draft";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";
import {
  SalesDocumentDispatchStatus,
  SalesDocumentOutputActions,
  useSalesDocumentOutput,
  useSalesDocumentPdf,
} from "./document-output";
import { useFinanceAccess } from "./access";
import { deliveryBillingState } from "./billing-header";
import { useSourceInvoices } from "./source-invoices";
import { DocumentHeader } from "./document-header";
import { WorkflowStartAction } from "./erp-workflows/start";
import { OrderNet } from "./order-indicators";
import { invoiceRecordHref, newInvoiceDraftHref } from "./invoice-record";
import {
  logisticsReturnHref,
  useLogisticsReturnsHref,
} from "./logistics-return-link";
import { DeliveryDetailsReadout } from "./delivery-details";
import { DocumentAddressDetails } from "./document-address-fields";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";
import { SalesWorkTabs } from "./work-tabs";

export const resumeDeliveries = "resumeDeliveries";

export function deliveryRecordHref(base: string, id: string, resume = false) {
  return `${base}?${new URLSearchParams({
    kind: "delivery",
    id,
    ...(resume ? { [resumeDeliveries]: "1" } : {}),
  })}`;
}

export function deliveryKindLabel(kind: SalesDeliveryKind, locale: Locale) {
  return {
    delivery: { de: "Lieferschein", en: "Delivery note" },
    service: { de: "Leistungsnachweis", en: "Service completion" },
    direct: { de: "Direktversand", en: "Dropshipping" },
  }[kind][locale];
}

type Localize = (de: string, en: string) => string;

export function DeliveryRecord({
  id,
  allowed,
  quick = false,
  returnTo,
  customerSalesReturn,
  beforeOpenFull,
}: {
  id: string;
  allowed: boolean;
  quick?: boolean;
  returnTo?: string;
  customerSalesReturn?: string;
  beforeOpenFull?: () => void;
}) {
  const { project, locale } = useWorkspace();
  const path = allowed
    ? `${financePath(project.id)}/sales/records/delivery/${id}`
    : null;
  const resource = useResource<SalesRecord>(path);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const wrapper = quick ? "work-stack min-w-0" : "support-page min-w-0";
  const title = L("Lieferschein", "Delivery note");
  if (!allowed) {
    return (
      <div className={wrapper}>
        {!quick && <PageHead title={title} description="" />}
        <Alert>
          {L(
            "Dieser Lieferschein ist für dich nicht verfügbar.",
            "This delivery note is unavailable to you.",
          )}
        </Alert>
      </div>
    );
  }
  if (resource.errorPath === path && resource.error) {
    return (
      <div className={wrapper}>
        {!quick && <PageHead title={title} description="" />}
        {[401, 403, 404].includes(resource.error.status) ? (
          <Alert>
            {L(
              "Dieser Lieferschein ist für dich nicht verfügbar.",
              "This delivery note is unavailable to you.",
            )}
          </Alert>
        ) : (
          <ResourceError error={resource.error} retry={resource.refresh} />
        )}
      </div>
    );
  }
  if (resource.path !== path || resource.loading || resource.data?.id !== id) {
    return (
      <div className={wrapper}>
        {!quick && <PageHead title={title} description="" />}
        <Loading
          label={L("Lieferschein wird geladen …", "Loading delivery note…")}
        />
      </div>
    );
  }
  return (
    <DeliveryLayout
      record={resource.data}
      quick={quick}
      returnTo={returnTo}
      customerSalesReturn={customerSalesReturn}
      beforeOpenFull={beforeOpenFull}
    />
  );
}

function DeliveryLayout({
  record,
  quick,
  returnTo,
  customerSalesReturn,
  beforeOpenFull,
}: {
  record: SalesRecord;
  quick: boolean;
  returnTo?: string;
  customerSalesReturn?: string;
  beforeOpenFull?: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { features, hrefOf, deliveryShipmentWorkflow: DeliveryShipmentWorkflow } = useShell();
  const { write } = useFinanceAccess();
  const output = useSalesDocumentOutput("delivery", record.id);
  const documentPdf = useSalesDocumentPdf(output);
  const draftContextPath =
    write && record.lines.length && !record.noChargeReplacement
      ? `${financePath(project.id)}/sales/deliveries/${record.id}/invoice-draft-context`
      : null;
  const draftContext = useResource<SalesInvoiceDraftContext>(draftContextPath);
  const billing = deliveryBillingState(
    record,
    write,
    draftContextPath !== null &&
      draftContext.path === draftContextPath &&
      !draftContext.loading &&
      !draftContext.error
      ? draftContext.data
      : null,
  );
  const billedInvoices = record.relatedDocuments?.filter(
    ({ kind }) => kind === "invoice",
  );
  const sourceInvoices = useSourceInvoices(
    record.noChargeReplacement ? null : { deliveryId: record.id, documentStatus: "draft" },
  );
  const invoiceDrafts = sourceInvoices.items ?? [];
  const linkedInvoice =
    billing === "invoiced" && billedInvoices?.length === 1
      ? billedInvoices[0]
      : null;
  const billingError =
    draftContextPath &&
    draftContext.errorPath === draftContextPath &&
    draftContext.error;

  const pathname = usePathname();
  const params = useSearchParams();
  const heading = useRef<HTMLHeadingElement>(null);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const view = quick
    ? salesDeliveryQuickStudioView
    : salesDeliveryDetailStudioView;
  const standardLayout = quick
    ? salesDeliveryQuickStandardLayout
    : salesDeliveryDetailStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    standardLayout,
  );
  const access: StudioAccess = {
    view,
    mode: "view",
    canRead: (field) => field.readPermission === "sales.read",
    canReadComponent: (component) => component.permission === "sales.read",
  };
  const layout = studio.layout?.nodes.some((node) =>
    studioNodeReachable(node, access),
  )
    ? studio.layout
    : standardLayout(locale);
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: !quick,
  });
  const title = deliveryKindLabel(record.deliveryKind ?? "delivery", locale);
  const ordersVisit = params.get(salesOrdersVisit);
  const orderHref = (id: string) =>
    `${hrefOf("sales-record")}?${new URLSearchParams({
      kind: "order",
      id,
      studioSection: "documents",
      ...(params.get(salesOrdersResume) === "1" && {
        [salesOrdersResume]: "1",
        ...(ordersVisit && { [salesOrdersVisit]: ordersVisit }),
      }),
    })}`;
  const consolidatedSources = record.sources;
  const nativeCombinedPositions =
    consolidatedSources &&
    ![...walkStudioNodes(layout.nodes)].some(
      ({ node }) =>
        node.kind === "registered" &&
        node.componentId === salesDeliveryComponentIds.positions &&
        studioNodeReachable(node, access),
    );

  const deliveriesHref = `${hrefOf("sales-deliveries")}?${resumeDeliveries}=1`;
  const values = {
    [salesDeliveryFieldIds.reference]: record.reference,
    [salesDeliveryFieldIds.orderReference]: consolidatedSources
      ? consolidatedSources.map(({ reference }) => reference).join(", ")
      : record.source?.reference,
    [salesDeliveryFieldIds.orderRevision]: consolidatedSources
      ? consolidatedSources.map(({ id, reference, revision }) => (
          <span key={id} className="block">
            {reference} · {revision ?? "—"}
          </span>
        ))
      : record.source?.revision,
    [salesDeliveryFieldIds.customerName]: record.customerName,
    [salesDeliveryFieldIds.kind]: title,
    [salesDeliveryFieldIds.netValue]: (
      <OrderNet value={record.netValue ?? null} locale={locale} />
    ),
    [salesDeliveryFieldIds.createdAt]: (
      <time dateTime={record.createdAt}>
        {new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeZone: project.timezone,
        }).format(new Date(record.createdAt))}
      </time>
    ),
    [salesDeliveryFieldIds.deliveredOn]: record.documentDate && (
      <time dateTime={record.documentDate}>
        {new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeZone: "UTC",
        }).format(new Date(record.documentDate))}
      </time>
    ),
  };

  useEffect(() => {
    if (!quick) heading.current?.focus();
  }, [quick, record.id]);

  const recordHref = hrefOf("sales-record");
  const invoiceDraftLink = ({ id, reference }: (typeof invoiceDrafts)[number]) => (
    <Button asChild size="sm" key={id}>
      <AppLink
        href={`${recordHref}?${new URLSearchParams({
          kind: "invoice",
          mode: "draft",
          id,
          fromDelivery: record.id,
        })}`}
        onNavigate={beforeOpenFull}
      >
        {L("Rechnungsentwurf öffnen", "Open invoice draft")} · {reference}
      </AppLink>
    </Button>
  );
  const invoiceLink = (
    { id, reference }: NonNullable<typeof billedInvoices>[number],
    showReference: boolean,
  ) => (
    <Button asChild size="sm" key={id}>
      <CustomerSalesDocumentLink href={`${invoiceRecordHref(recordHref, id)}&fromDelivery=${record.id}`}>
        {L("Rechnung öffnen", "Open invoice")}
        {showReference && ` · ${reference}`}
      </CustomerSalesDocumentLink>
    </Button>
  );
  const canDraftInvoice = billing === "open" || billing === "partial";
  const activeDraft =
    canDraftInvoice && invoiceDrafts.length === 1 ? invoiceDrafts[0] : null;
  const checkingDrafts = canDraftInvoice && sourceInvoices.loading;
  const createInvoiceDraft = canDraftInvoice && !checkingDrafts && (
    <Button asChild size="sm">
      <AppLink
        href={`${newInvoiceDraftHref(recordHref, record.id)}&fromDelivery=${record.id}`}
        onNavigate={beforeOpenFull}
      >
        {L("Rechnungsentwurf erstellen", "Create invoice draft")}
      </AppLink>
    </Button>
  );
  const invoicePrimary = activeDraft
    ? invoiceDraftLink(activeDraft)
    : checkingDrafts
      ? <Button type="button" disabled size="sm">
          {L("Rechnungsentwürfe werden geprüft …", "Checking invoice drafts…")}
        </Button>
      : createInvoiceDraft || (linkedInvoice && invoiceLink(linkedInvoice, false));
  const otherInvoices =
    billedInvoices?.filter(({ id }) => id !== linkedInvoice?.id) ?? [];
  const otherDrafts = invoiceDrafts.filter(({ id }) => id !== activeDraft?.id);
  const billingUnavailable =
    billing === "historical"
      ? L(
          "Die historischen Rechnungsmengen sind unklar. Prüfe die ursprünglichen Belege vor der Abrechnung.",
          "Historical invoice quantities are uncertain. Check the original documents before invoicing.",
        )
      : billing === "readOnly"
        ? L(
            "Nur Lesezugriff. Für die Abrechnung ist eine Schreibberechtigung erforderlich.",
            "Read-only access. Invoicing requires write access.",
          )
        : billing === "noCharge"
          ? L(
              "Für kostenlosen Ersatz wird keine Rechnung erstellt.",
              "A no-charge replacement cannot be invoiced.",
            )
          : billingError || !draftContextPath
            ? L(
                "Die abrechenbaren Mengen sind nicht verfügbar. Öffne den Lieferschein erneut.",
                "Billable quantities are unavailable. Reopen the delivery note.",
              )
            : billing === "invoiced" && !billedInvoices?.length
              ? L(
                  "Keine Restmenge verfügbar. Prüfe die zugeordneten Rechnungen.",
                  "No quantity remains. Check the linked invoices.",
                )
              : null;
  const workflowOrder =
    write && features?.erpWorkflows === true && !consolidatedSources &&
    !record.noChargeReplacement && record.deliveryKind === "delivery" &&
    record.source?.kind === "order"
      ? record.source
      : undefined;
  const followup = (
    <>
      {workflowOrder && (
        <WorkflowStartAction
          canWrite={write}
          orders={[{ id: workflowOrder.id, label: workflowOrder.reference }]}
          delivery={{ id: record.id, label: record.reference }}
        />
      )}
      {activeDraft && createInvoiceDraft}
      {sourceInvoices.error && (
        <Button type="button" variant="outline" size="sm" onClick={sourceInvoices.refresh}>
          {L("Verknüpfte Entwürfe erneut laden", "Reload linked drafts")}
        </Button>
      )}
      {otherDrafts.map(invoiceDraftLink)}
      {otherInvoices.map((invoice) => invoiceLink(invoice, true))}
      {!canDraftInvoice && !linkedInvoice && (
        <Button type="button" disabled size="sm">
          {L("Rechnungsentwurf erstellen", "Create invoice draft")}
        </Button>
      )}
    </>
  );
  const showFollowup = Boolean(
    workflowOrder ||
    activeDraft ||
    sourceInvoices.error ||
    otherDrafts.length ||
    otherInvoices.length ||
    (!canDraftInvoice && !linkedInvoice),
  );
  const recordContent = (
    <div
      className="work-stack min-w-0"
      data-testid={quick ? "sales-delivery-quick" : "sales-delivery-detail"}
    >
      {!quick && (
        <PageHead title={title} description="">
          <BackToCustomerSales href={customerSalesReturn} locale={locale} />
          <Button
            asChild
            size="sm"
            variant="outline"
            className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          >
            <AppLink href={deliveriesHref}>
              {L("Zurück zu Lieferscheinen", "Back to delivery notes")}
            </AppLink>
          </Button>
        </PageHead>
      )}
      {!quick && <SalesWorkTabs />}
      <DocumentHeader
        kind="delivery"
        quick={quick}
        headingRef={heading}
        reference={record.reference}
        customer={record.customerName}
        badges={
          <>
            <Badge tone="success">{L("Gebucht", "Booked")}</Badge>
            {record.deliveryKind && record.deliveryKind !== "delivery" && (
              <Badge>{title}</Badge>
            )}
            {billing === "noCharge" && (
              <Badge>{L("Kostenloser Ersatz", "No-charge replacement")}</Badge>
            )}
            {billing === "partial" && (
              <Badge tone="blue">
                {L("Teilweise berechnet", "Partly invoiced")}
              </Badge>
            )}
            {billing === "invoiced" && (
              <Badge>{L("Vollständig berechnet", "Fully invoiced")}</Badge>
            )}
          </>
        }
        facts={[
          {
            label:
              record.deliveryKind === "service"
                ? L("Leistungsdatum", "Performed on")
                : L("Lieferdatum", "Delivery date"),
            value: values[salesDeliveryFieldIds.deliveredOn] ?? "—",
          },
          {
            label: L("Nettowert", "Net value"),
            value: values[salesDeliveryFieldIds.netValue],
          },
        ]}
        primary={invoicePrimary}
        primaryPurpose={invoicePrimary ? "followup" : undefined}
        blocker={billingUnavailable}
        openRecord={
          quick && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
            >
              <AppLink
                href={deliveryRecordHref(
                  hrefOf("sales-record"),
                  record.id,
                  true,
                )}
                onNavigate={beforeOpenFull}
              >
                {L("Lieferschein öffnen", "Open delivery note")}
              </AppLink>
            </Button>
          )
        }
        links={
          <>
            {!consolidatedSources && record.source?.kind === "order" && (
              <CustomerSalesDocumentLink
                href={orderHref(record.source.id)}
                className="text-link min-w-0 [overflow-wrap:anywhere]"
              >
                {L("Auftrag", "Order")} {record.source?.reference}
              </CustomerSalesDocumentLink>
            )}
          </>
        }
        groups={[
          ...(showFollowup ? [{ id: "followup" as const, content: followup }] : []),
          {
            id: "output",
            content: (
              <SalesDocumentOutputActions
                key={record.id}
                output={output}
                pdf={documentPdf}
                write={write}
              />
            ),
          },
        ]}
        studio={
          <>
            <ErpStudioLayoutTools
              projectId={project.id}
              locale={locale}
              viewKey={view.key}
              returnTo={
                returnTo ?? (params.size ? `${pathname}?${params}` : pathname)
              }
              active={studio.active}
            />
            {!quick && studio.active && (
              <StudioProfilePicker projectId={project.id} locale={locale} />
            )}
          </>
        }
      />
      {consolidatedSources && (
        <section
          className="work-stack min-w-0"
          data-testid="sales-delivery-sources"
        >
          <h3 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Quellaufträge", "Source orders")}
          </h3>
          <ul className="m-0 flex list-none flex-wrap gap-ods-8 p-0">
            {consolidatedSources.map((source) => (
              <li
                key={source.id}
                className="min-w-0 max-w-full"
                data-order-id={source.id}
              >
                <CustomerSalesDocumentLink
                  href={orderHref(source.id)}
                  className="text-link inline-flex min-h-[var(--ods-mobile-touch-target)] max-w-full flex-wrap items-center gap-x-ods-8 px-2 orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                >
                  <span className="[overflow-wrap:anywhere]">
                    {source.reference}
                  </span>
                  {source.revision !== undefined && (
                    <span className="muted text-ods-label">
                      {L("Revision", "Revision")} {source.revision}
                    </span>
                  )}
                </CustomerSalesDocumentLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      {nativeCombinedPositions && (
        <details className="work-stack min-w-0">
          <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
            {L("Positionen und Quellaufträge", "Line items and source orders")}
          </summary>
          <DeliveryPositions
            record={record}
            locale={locale}
            L={L}
            orderHref={orderHref}
          />
        </details>
      )}
      {!quick &&
        features?.shipmentWorkflow &&
        DeliveryShipmentWorkflow &&
        record.deliveryKind !== "service" &&
        record.deliveryKind !== "direct" && (
          <DeliveryShipmentWorkflow
            key={record.id}
            deliveryId={record.id}
            reference={record.reference}
          />
        )}
      {studio.loading && !studio.active ? (
        <Loading label={L("Layout wird geladen …", "Loading layout…")} />
      ) : (
        <StudioLayoutRuntime
          {...access}
          layout={layout}
          locale={locale}
          navigation={quick ? undefined : navigation}
          canWrite={() => false}
          renderField={(node, field) => (
            <dl className="record-detail min-w-0">
              <div>
                <dt>{node.label ?? field.label[locale]}</dt>
                <dd className="[overflow-wrap:anywhere]">
                  {values[field.id as keyof typeof values] ?? "—"}
                </dd>
              </div>
            </dl>
          )}
          renderComponent={(_node, component) => {
            switch (component.id) {
              case salesDeliveryComponentIds.positions:
                return (
                  <DeliveryPositions
                    record={record}
                    locale={locale}
                    L={L}
                    orderHref={orderHref}
                  />
                );
              case salesDeliveryComponentIds.overview:
                return (
                  <DeliveryContext
                    record={record}
                    L={L}
                    recordHref={hrefOf("sales-record")}
                  />
                );
              case salesDeliveryComponentIds.dispatchStatus:
                return <SalesDocumentDispatchStatus output={output} />;
              default:
                return null;
            }
          }}
        />
      )}
    </div>
  );
  return quick ? (
    recordContent
  ) : (
    <RecordWorkspace navigation={navigation.rail}>
      {recordContent}
    </RecordWorkspace>
  );
}

function DeliveryPositions({
  record,
  locale,
  L,
  orderHref,
}: {
  record: SalesRecord;
  locale: Locale;
  L: Localize;
  orderHref: (id: string) => string;
}) {
  const { lines, source, sources } = record;
  if (!lines.length)
    return (
      <Empty
        title={L(
          "Keine Lieferpositionen verfügbar.",
          "No delivery lines are available.",
        )}
      />
    );
  const heading = L("Gelieferte Positionen", "Delivered line items");
  return (
    <section className="work-stack min-w-0">
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{heading}</h3>
      {!sources && source?.reference && (
        <p className="muted min-w-0 [overflow-wrap:anywhere]">
          {L("Auftrag", "Order")} {source.reference}
          {source.revision !== undefined &&
            ` · ${L("Revision", "Revision")} ${source.revision}`}
        </p>
      )}
      <div
        className="table-wrap max-w-full"
        role="region"
        aria-label={heading}
        tabIndex={0}
      >
        <table className="table-plain-head" aria-label={heading}>
          <thead>
            <tr>
              <th scope="col">{L("Pos.", "Line")}</th>
              {sources && (
                <th scope="col">{L("Quellauftrag", "Source order")}</th>
              )}
              <th scope="col">
                {L("Artikel / Beschreibung", "Item / description")}
              </th>
              <th scope="col">{L("Geliefert", "Delivered")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const unit = line.unitSnapshot?.unitCode ?? line.unit;
              return (
                <tr
                  key={line.id ?? index}
                  data-order-id={line.source?.id}
                  data-testid="sales-delivery-position"
                >
                  <th scope="row">{line.position ?? index + 1}</th>
                  {sources && (
                    <td className="[overflow-wrap:anywhere]">
                      {line.source ? (
                        <>
                          <CustomerSalesDocumentLink
                            href={orderHref(line.source.id)}
                            className="text-link"
                          >
                            {line.source.reference}
                          </CustomerSalesDocumentLink>
                          {line.source.revision !== undefined && (
                            <span className="muted block text-ods-label">
                              {L("Revision", "Revision")} {line.source.revision}
                            </span>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  <td className="[overflow-wrap:anywhere]">
                    {line.articleNumber && (
                      <small className="block">
                        {L("Art.-Nr.", "Item no.")} {line.articleNumber}
                      </small>
                    )}
                    {line.articleName && <strong>{line.articleName} </strong>}
                    {line.description.trim() !== line.articleName?.trim() && line.description}
                    <SalesQuantityBasis
                      snapshot={line.unitSnapshot}
                      locale={locale}
                    />
                  </td>
                  <td className="tabular-nums">
                    {[displaySalesQuantity(line.quantity, locale), unit]
                      .filter(Boolean)
                      .join(" ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DeliveryContext({
  record,
  L,
  recordHref,
}: {
  record: SalesRecord;
  L: Localize;
  recordHref: string;
}) {
  const invoices =
    record.relatedDocuments?.filter(({ kind }) => kind === "invoice") ?? [];
  const returnsHref = useLogisticsReturnsHref();
  const returns = returnsHref
    ? (record.relatedDocuments?.filter(({ kind }) => kind === "return") ?? [])
    : [];

  const destination = record.deliveryDestination;
  const directAddress = record.draftAddress;
  const destinationLabels = {
    delivery: L("Versand", "Shipping"),
    pickup: L("Abholung", "Pickup"),
    service: L("Leistungsort", "Service location"),
  } as const;
  if (
    !destination &&
    !record.documentAddresses &&
    !directAddress &&
    !record.deliveryDetails &&
    !invoices.length &&
    !returns.length
  ) {
    return (
      <Empty
        title={L(
          "Keine Lieferangaben hinterlegt.",
          "No delivery details are recorded.",
        )}
      />
    );
  }
  return (
    <section className="work-stack min-w-0">
      {(destination || directAddress) && (
        <dl className="record-detail">
          {destination && (
            <div>
              <dt>{L("Erfüllungsort", "Fulfilment destination")}</dt>
              <dd>
                {destinationLabels[destination.kind]} · {destination.country}
              </dd>
            </div>
          )}
          {directAddress && (
            <div>
              <dt>
                {L("Bestätigte Auftragsadresse", "Released order address")}
              </dt>
              <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                {formattedSalesDocumentAddress({
                  ...directAddress,
                  houseNumber: directAddress.houseNumber ?? null,
                  extra: directAddress.extra ?? null,
                  region: directAddress.region ?? null,
                })}
                {"\n"}
                {directAddress.countryCode}
              </dd>
            </div>
          )}
        </dl>
      )}
      <DocumentAddressDetails addresses={record.documentAddresses} L={L} />
      <DeliveryDetailsReadout details={record.deliveryDetails} L={L} />
      {returnsHref && returns.length > 0 && (
        <section>
          <h3 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Zugeordnete Retouren", "Linked returns")}
          </h3>
          <ul className="m-0 flex list-none flex-wrap gap-ods-8 p-0">
            {returns.map(({ id, reference }) => (
              <li key={id} className="min-w-0 max-w-full">
                <AppLink
                  className="text-link inline-flex min-h-[var(--ods-mobile-touch-target)] items-center orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)] [overflow-wrap:anywhere]"
                  href={logisticsReturnHref(returnsHref, id)}
                >
                  {reference}
                </AppLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      {invoices.length > 0 && (
        <section>
          <h3 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Zugeordnete Rechnungen", "Linked invoices")}
          </h3>
          <ul className="m-0 flex list-none flex-wrap gap-ods-8 p-0">
            {invoices.map(({ id, reference }) => (
              <li key={id} className="min-w-0 max-w-full">
                <CustomerSalesDocumentLink
                  className="text-link inline-flex min-h-[var(--ods-mobile-touch-target)] items-center orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)] [overflow-wrap:anywhere]"
                  href={`${invoiceRecordHref(recordHref, id)}&fromDelivery=${record.id}`}
                >
                  {reference}
                </CustomerSalesDocumentLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
