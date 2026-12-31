"use client";

import { CommerceLifecycleLink } from "@/platform/commerce/lifecycle-link";
import { CommerceOrderSource, useCommercePartnerRead } from "@/platform/commerce/partner-source";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useSalesWork } from "./work-tabs";
import { DocumentHeader } from "./document-header";
import { WorkflowStartAction } from "./erp-workflows/start";
import { orderHeaderPlan, orderProgress, orderBlockers } from "./order-header";
import { OrderInvoiceSources } from "./order-invoice-sources";
import { OrderShippingReadiness } from "./order-shipping-readiness";
import { OrderNet, OrderIndicator } from "./order-indicators";
import { OrderDispatchNote, OrderRecordSummary } from "./order-record-summary";
import styles from "./order-record-summary.module.css";
import { deliveryBillingState } from "./billing-header";
import { deliveryRecordHref } from "./delivery-record";
import {
  newInvoiceDraftHref,
  newServiceInvoiceDraftHref,
  invoiceRecordHref,
} from "./invoice-record";
import type { SalesInvoiceDraftContext } from "../../../../../packages/schemas/src/sales-invoice-draft";
import { SalesQuantityBasis } from "./sales-position-unit";
import {
  displaySalesQuantity,
  hasSalesQuantity,
} from "./sales-position-values";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import {
  logisticsReturnHref,
  useLogisticsReturnsHref,
} from "./logistics-return-link";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import { CustomerSalesDocumentLink } from "@/platform/ui/partner-sales-navigation";
import { CustomerReplacementList } from "@/platform/ui/customer-replacement-list";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import {
  SalesInvoiceSettlementPanel,
  useSalesSettlementFinanceRead,
} from "@/platform/ui/sales-invoice-settlement";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  salesOrderFulfillmentPlacement,
  hasSalesOrderAdvancePlacement,
  hasSalesOrderProcessStatusPlacement,
  hasSalesOrderDocumentFlowPlacement,
  hasSalesOrderReservationPlacement,
  hasSalesOrderReplacementPlacement,
  hasSalesOrderRevisionHistoryPlacement,
  hasSalesOrderServiceProofPlacement,
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderPaymentsAvailableId,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
  salesOrderStudioFieldIds,
} from "../../../../../packages/studio/src/sales-order-record";
import { formattedSalesDocumentAddress } from "../../../../../packages/schemas/src/sales-document-addresses";
import { useFinanceAccess } from "./access";
import { financePath, orderDraftHref, salesOrdersResume, salesOrdersVisit } from "./api";
import { DeliveryDetailsReadout, deliveryFields } from "./delivery-details";
import { DocumentAddressDetails } from "./document-address-fields";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import {
  OrderAdvanceActions,
  OrderAdvanceFallback,
  OrderAdvancePanel,
} from "./order-advance";
import { OrderConfirmationActions } from "./order-confirmation-actions";
import { orderRecordReference } from "./order-reference";
import { OrderTechnicalDetails } from "./order-technical-details";
import {
  DiscountApprovalControls,
  DiscountApprovalStatus,
} from "./discount-approval";
import {
  OrderProcessActions,
  OrderProcessStatus,
  OrderProcessStatusFallback,
} from "./order-process-profile";
import {
  documentFlowSections,
  OrderDocumentFlow,
  OrderDocumentFlowFallback,
  OrderDocumentFlowProvider,
} from "./order-document-flow";
import { ImmediateSaleAction } from "./immediate-sale-action";
import { OrderConfirmationHistory, orderConfirmationHref } from "./order-confirmation-history";
import { offerRecordHref } from "./offer-links";
import { OrderRevisionActions } from "./order-revision-actions";
import { OrderDirectRevision } from "./order-direct-revision";
import {
  orderPaymentMethodLabel,
  orderPaymentTermLabel,
} from "./order-revision-details";
import { OrderRevisionHistory } from "./order-revision-history";
import { OrderReservationActions } from "./order-reservation-actions";
import { OrderReservationPanel } from "./order-reservation-panel";
import { DeliveryAssistantAction, OrderDeliveryBookingResult } from "./delivery-assistant";
import {
  DeliveryFollowupActions,
  DeliveryFollowupStatus,
} from "./delivery-followup";
import {
  OrderServiceProofs,
  OrderServiceRecording,
  useOrderServiceProofs,
} from "./order-service-proofs";
import {
  MilestoneBillingProjection,
  OrderMilestoneBillingActions,
  useOrderMilestoneBilling,
} from "./milestone-billing";
import {
  directFulfillmentBlockLabel,
  SalesDirectFulfillmentAction,
  SalesDirectFulfillmentStatus,
  useSalesDirectFulfillment,
} from "./direct-fulfillment";
import {
  OrderProcurementAction,
  OrderProcurementStatus,
  useOrderProcurement,
} from "./order-procurement";

const copy = {
  de: {
    unavailable: "Dieser Auftrag ist für dich nicht verfügbar.",
    failed: "Der Auftrag konnte nicht geladen werden.",
    loading: "Auftrag wird geladen …",
    retry: "Erneut versuchen",
    states: {
      accepted: "Angenommen",
      open: "Offen",
      closed: "Geschlossen",
      draft: "Entwurf",
    },
    kinds: {
      offer: "Angebot",
      order: "Auftrag",
      delivery: "Lieferschein",
      invoice: "Rechnung",
      return: "Retoure",
      confirmation: "Auftragsbestätigung",
    },
    payment: {
      open: "Offen",
      partially_paid: "Teilweise ausgeglichen",
      settled: "Ausgeglichen",
    },
    positions: "Auftragspositionen",
    emptyPositions: "Keine Auftragspositionen verfügbar.",
    position: "Pos.",
    description: "Artikel / Beschreibung",
    quantity: "Bestellt",
    reserved: "Reserviert",
    delivered: "Geliefert",
    performed: "Erbracht",
    canceled: "Storniert",
    outstanding: "Offen",
    unitNet: "Nettostückpreis",
    taxRate: "Steuersatz",
    draftAddress: "Auftragsadresse",
    editDraft: "Entwurf bearbeiten",
    documents: "Verknüpfte Belege",
    payments: "Zahlungsstatus",
    document: "Beleg",
    date: "Belegdatum",
  },
  en: {
    unavailable: "This order is unavailable to you.",
    failed: "The order could not be loaded.",
    loading: "Loading order…",
    retry: "Try again",
    states: {
      accepted: "Accepted",
      open: "Open",
      closed: "Closed",
      draft: "Draft",
    },
    kinds: {
      offer: "Offer",
      order: "Order",
      delivery: "Delivery note",
      invoice: "Invoice",
      return: "Return",
      confirmation: "Order confirmation",
    },
    payment: {
      open: "Open",
      partially_paid: "Partly settled",
      settled: "Settled",
    },
    positions: "Order line items",
    emptyPositions: "No order line items are available.",
    position: "Line",
    description: "Item / description",
    quantity: "Ordered",
    reserved: "Reserved",
    delivered: "Delivered",
    performed: "Performed",
    canceled: "Canceled",
    outstanding: "Outstanding",
    unitNet: "Net unit price",
    taxRate: "Tax rate",
    draftAddress: "Order address",
    editDraft: "Edit draft",
    documents: "Related documents",
    payments: "Payment status",
    document: "Document",
    date: "Document date",
  },
};

type OrderRecordProps = {
  id: string;
  mode: "quick" | "detail";
  returnTo?: string;
  onUpdated?: () => void;
  onEditQuick?: () => void;
  beforeOpenConfirmation?: () => string;
  openFull?: ReactNode;
  navigationActions?: ReactNode;
  renderDraft?: (record: SalesRecord, refresh: () => void) => ReactNode;
  showRead?: boolean;
  pickLists?: boolean;
};
type OrderDocument = NonNullable<SalesRecord["relatedDocuments"]>[number];
type DocumentReference = Omit<OrderDocument, "kind"> & {
  kind: SalesRecord["kind"] | OrderDocument["kind"];
};
const columns = [
  "quantity",
  "reserved",
  "delivered",
  "performed",
  "canceled",
  "outstanding",
  "unitNet",
] as const;

export function OrderRecordContent({
  id,
  mode,
  returnTo,
  ...actions
}: OrderRecordProps) {
  const { identity, project, revision, locale } = useWorkspace();
  const { modules } = useShell();
  const sales = modules.find((module) => module.id === "sales");
  const canRead =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const financeRead = useSalesSettlementFinanceRead();
  const commerceRead = useCommercePartnerRead();

  return (
    <div
      className={mode === "quick" ? "min-w-0 p-ods-12" : "min-w-0"}
      data-testid={`sales-order-${mode}`}
    >
      {canRead ? (
        <LoadedOrderRecord
          key={`${identity.user.id}:${project.workspaceId}:${project.id}:${id}:${mode}:${sales.access}:${financeRead}:${revision}`}
          id={id}
          mode={mode}
          returnTo={returnTo}
          {...actions}
          financeRead={financeRead}
          commerceRead={commerceRead}
        />
      ) : (
        <Alert>{copy[locale].unavailable}</Alert>
      )}
    </div>
  );
}

function LoadedOrderRecord({
  id,
  mode,
  returnTo,
  financeRead,
  commerceRead,
  onUpdated,
  renderDraft,
  showRead = true,
  pickLists,
  ...actions
}: OrderRecordProps & { financeRead: boolean; commerceRead: boolean }) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const inventory = useModuleAccess("inventory");
  const path = `${financePath(project.id)}/sales/records/order/${encodeURIComponent(id)}`;
  const result = useResource<SalesRecord>(path);
  if (result.errorPath === path && result.error) {
    return [401, 403, 404].includes(result.error.status) ? (
      <Alert>{copy[locale].unavailable}</Alert>
    ) : (
      <Alert kind="error">
        <p>{copy[locale].failed}</p>
        <Button size="sm" variant="outline" onClick={result.refresh}>
          {copy[locale].retry}
        </Button>
      </Alert>
    );
  }
  if (result.loading || result.path !== path)
    return <Loading label={copy[locale].loading} />;
  if (result.data?.kind !== "order" || result.data.id !== id)
    return <Alert>{copy[locale].unavailable}</Alert>;

  if (pickLists) {
    return inventory.write ? (
      <div className="work-stack min-w-0">
        {mode === "detail" && <h2 className="[font-weight:var(--ods-weight-semibold)]">{orderRecordReference(result.data)}</h2>}
        {actions.openFull}
        <OrderReservationPanel
          orderId={id}
          reference={orderRecordReference(result.data)}
          showPickStatus
        />
      </div>
    ) : <Alert>{copy[locale].unavailable}</Alert>;
  }

  const draftEditor =
    result.data.state === "draft" ? renderDraft?.(result.data, result.refresh) : null;
  const source = commerceRead && result.data.commerce && (
    <div className={styles.commerceSource}>
      <CommerceOrderSource commerce={result.data.commerce} />
    </div>
  );
  if (draftEditor)
    return (
      <>
        <CommerceLifecycleLink kind="order" recordId={id} />
        {source}
        {draftEditor}
      </>
    );
  if (!showRead) return null;

  return (
    <OrderDocumentFlowProvider record={result.data}>
      <CommerceLifecycleLink kind="order" recordId={id} />
      {source}
      <OrderLayout
        record={result.data}
        mode={mode}
        returnTo={
          returnTo ?? (mode === "quick" ? hrefOf("sales-orders") : undefined)
        }
        financeRead={financeRead}
        {...actions}
        onUpdated={() => {
          result.refresh();
          onUpdated?.();
        }}
      />
    </OrderDocumentFlowProvider>
  );
}

function RecordDate({
  value,
  locale,
  timezone = "UTC",
}: {
  value: string;
  locale: Locale;
  timezone?: string;
}) {
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: timezone,
      }).format(new Date(value))}
    </time>
  );
}

function OrderLayout({
  record,
  mode,
  returnTo,
  financeRead,
  onUpdated,
  onEditQuick,
  beforeOpenConfirmation,
  openFull,
  navigationActions,
}: Omit<OrderRecordProps, "id"> & {
  record: SalesRecord;
  financeRead: boolean;
}) {
  const { locale, project } = useWorkspace();
  const { features, hrefOf, modules } = useShell();
  const inventory = modules.find((module) => module.id === "inventory");
  const inventoryRead = Boolean(
    inventory &&
    moduleUsable(inventory) &&
    accessReaches(inventory.access, "editor"),
  );
  const { write } = useFinanceAccess();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const search = params.toString();
  const heading = useRef<HTMLHeadingElement>(null);
  const [revisionEditor, setRevisionEditor] = useState<string>();
  const fallbackFulfillment = useRef<HTMLElement>(null);
  const relatedRegion = useRef<HTMLDivElement>(null);
  const confirmationHistoryRegion = useRef<HTMLDivElement>(null);
  const detail = mode === "detail";
  const requestedLine = detail ? params.get("procurementLine") : null;
  const selectedLine = record.lines.find(
    (line) => line.id === requestedLine && !line.requiresServiceProof,
  )?.id;
  const purchasing = modules.find((module) => module.id === "purchasing");
  const logistics = modules.find((module) => module.id === "logistics");
  const purchaseRead = Boolean(purchasing && moduleUsable(purchasing));
  const logisticsRead = Boolean(
    logistics &&
    moduleUsable(logistics) &&
    accessReaches(logistics.access, "editor"),
  );
  const releasedOrder = record.state === "open" || record.state === "closed";
  const directSale = record.immediateSale === true;
  const noChargeReplacement = record.noChargeReplacement === true;
  const goodsFulfillment = !directSale && record.serviceOnly !== true;
  const deliveryAvailable =
    record.state === "open" &&
    orderProgress(record.lines).pending &&
    (noChargeReplacement || record.orderChangeAvailable === true);
  const hasServiceProofs =
    releasedOrder && record.lines.some((line) => line.serviceEligible === true);
  const serviceProofs = useOrderServiceProofs(record.id, hasServiceProofs);
  const milestoneBilling = useOrderMilestoneBilling(
    record.id,
    hasServiceProofs && !noChargeReplacement,
  );
  const milestoneItems = milestoneBilling.view?.items ?? [];
  const hasMilestoneBilling = milestoneItems.length > 0;

  const direct = useSalesDirectFulfillment(
    record.id,
    releasedOrder && goodsFulfillment && !noChargeReplacement,
  );
  const hasFulfillment =
    releasedOrder &&
    goodsFulfillment &&
    !noChargeReplacement &&
    Boolean(
      purchaseRead ||
      logisticsRead ||
      direct.status.data?.fulfillment ||
      selectedLine,
    );
  const procurement = useOrderProcurement(record.id, hasFulfillment);
  const procurementView =
    procurement.status.path === procurement.path && !procurement.status.loading
      ? procurement.status.data
      : null;
  const purchaseQueue =
    purchaseRead && purchasing && accessReaches(purchasing.access, "editor")
      ? hrefOf("purchasing-orders")
      : undefined;
  const directContext = direct.status.loading
    ? undefined
    : direct.status.data?.requestContext;
  const release = record.release;
  const representative = record.representativeReference;
  const hasRepresentativeReference = representative !== undefined;
  const advance = record.orderAdvance;
  const hasAdvance = advance !== undefined;
  const process = record.processProfile;
  const discountApproval = record.discountApproval;
  const deliveryFollowup = record.deliveryFollowup;
  const hasProcess = Boolean(process || discountApproval || deliveryFollowup);
  const processContent = hasProcess && (
    <div className="work-stack min-w-0">
      {process && <OrderProcessStatus profile={process} locale={locale} />}
      {discountApproval && (
        <DiscountApprovalStatus approval={discountApproval} locale={locale} />
      )}
      {deliveryFollowup && (
        <DeliveryFollowupStatus followup={deliveryFollowup} locale={locale} />
      )}
    </div>
  );
  const labels = copy[locale];
  const view = detail ? salesOrderDetailStudioView : salesOrderQuickStudioView;
  const standardLayout = detail
    ? salesOrderDetailStandardLayout
    : salesOrderQuickStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    standardLayout,
  );
  const standard = useMemo(
    () => standardLayout(locale),
    [standardLayout, locale],
  );
  const documents = useMemo<DocumentReference[]>(
    () => [
      ...(record.source ? [record.source] : []),
      ...(record.relatedDocuments ?? []),
    ],
    [record.source, record.relatedDocuments],
  );
  const deliveries = documents.filter(({ kind }) => kind === "delivery");
  const hasDeliveryShipping = Boolean(
    deliveries.length || record.shippingStatus,
  );
  const payments = useMemo(
    () =>
      financeRead
        ? documents.filter(
            (item) =>
              item.kind === "invoice" &&
              (item.settlement || item.paymentStatus),
          )
        : [],
    [documents, financeRead],
  );
  const paymentMethod = orderPaymentMethodLabel(record.paymentConditions);
  const paymentTerm = orderPaymentTermLabel(record.paymentConditions, locale);
  const hasTerms = Boolean(
    record.draftAddress ||
    record.documentAddresses?.billing ||
    record.documentAddresses?.shipping ||
    record.contentLanguage ||
    record.deliveryDetails?.shippingMethod ||
    deliveryFields.some(([key]) => record.deliveryDetails?.[key]) ||
    paymentMethod ||
    paymentTerm ||
    record.earlyPaymentDiscount,
  );
  const hasDocuments = Boolean(
    documents.length || (release && !noChargeReplacement),
  );
  const hasReplacements = Boolean(record.replacements?.length);
  const hasReservations =
    goodsFulfillment && inventoryRead && record.reservationAvailable === true;
  const access = useMemo<StudioAccess>(
    () => ({
      view,
      mode: "view",
      conditionValues: { [salesOrderPaymentsAvailableId]: payments.length > 0 },
      canRead: (field) => {
        if (field.id === salesOrderStudioFieldIds.shippingStatus)
          return Boolean(record.shippingStatus);
        if (field.id === salesOrderStudioFieldIds.availability)
          return Boolean(record.availability);
        if (field.id === salesOrderStudioFieldIds.representativeReference) {
          return hasRepresentativeReference;
        }
        return (
          field.readPermission === "sales.read" &&
          (field.id !== salesOrderStudioFieldIds.releaseRevision ||
            Boolean(release)) &&
          (field.id !== salesOrderStudioFieldIds.releasedAt ||
            Boolean(release?.releasedAt))
        );
      },
      canReadComponent: (component) => {
        switch (component.id) {
          case salesOrderStudioComponentIds.overview:
          case salesOrderStudioComponentIds.workspaceSummary:
            return hasTerms;
          case salesOrderStudioComponentIds.positions:
            return true;
          case salesOrderStudioComponentIds.documents:
            return hasDocuments;
          case salesOrderStudioComponentIds.deliveryShipping:
            return hasDeliveryShipping;
          case salesOrderStudioComponentIds.documentFlow:
          case salesOrderStudioComponentIds.documentFlowSources:
            return true;
          case salesOrderStudioComponentIds.replacements:
            return hasReplacements;
          case salesOrderStudioComponentIds.payments:
            return payments.length > 0;
          case salesOrderStudioComponentIds.advance:
            return hasAdvance;
          case salesOrderStudioComponentIds.processStatus:
            return hasProcess;
          case salesOrderStudioComponentIds.revisionHistory:
            return Boolean(release && !noChargeReplacement);
          case salesOrderStudioComponentIds.reservations:
            return hasReservations;
          case salesOrderStudioComponentIds.fulfillmentReferences:
            return hasFulfillment;
          case salesOrderStudioComponentIds.serviceProofs:
            return hasServiceProofs;
          case salesOrderStudioComponentIds.milestoneBilling:
            return hasMilestoneBilling;
          default:
            return false;
        }
      },
      hasComponentLicense: (key) =>
        (key === "module:finance" && financeRead) ||
        (key === "module:inventory" && inventoryRead),
    }),
    [
      view,
      record.availability,
      record.shippingStatus,
      hasTerms,
      hasDocuments,
      hasDeliveryShipping,
      hasReplacements,
      noChargeReplacement,
      payments.length,
      financeRead,
      release,
      hasRepresentativeReference,
      hasAdvance,
      hasProcess,
      hasReservations,
      hasFulfillment,
      hasServiceProofs,
      hasMilestoneBilling,
      inventoryRead,
    ],
  );
  const activeLayout = studio.layout;
  const layout = activeLayout?.nodes.some((node) =>
    studioNodeReachable(node, access),
  )
    ? activeLayout
    : standard;
  const hasHistoryPlacement = [...walkStudioNodes(layout.nodes)].some(
    ({ node, ancestors }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderStudioComponentIds.documents &&
      !node.rule &&
      !ancestors.some((ancestor) => ancestor.rule),
  );
  const fulfillmentPlacement = salesOrderFulfillmentPlacement(layout, (node) =>
    studioNodeReachable(node, access),
  );
  const fulfillmentEntry = selectedLine
    ? fulfillmentPlacement?.ancestors.findLast(
        (node) => node.kind === "navItem",
      )?.id
    : undefined;
  const recordReturnTo =
    returnTo ?? (search ? `${pathname}?${search}` : pathname);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const releaseLabel =
    release?.source === "offer"
      ? L("Aus angenommenem Angebot", "From accepted offer")
      : release
        ? L("Freigegeben", "Released")
        : L("Nicht freigegeben", "Not released");
  const confirmationHref = (id: string, navigation = false) => {
    const visit = navigation ? beforeOpenConfirmation?.() : undefined;
    const context = visit
      ? new URLSearchParams({ [salesOrdersResume]: "1", [salesOrdersVisit]: visit })
      : params;
    return orderConfirmationHref(hrefOf("sales-record"), id, context);
  };
  const history = release && !noChargeReplacement && (
    <div ref={confirmationHistoryRegion} tabIndex={-1} className="min-w-0">
      <OrderConfirmationHistory
        orderId={record.id}
        returnTo={recordReturnTo}
        currentRevision={release.revision}
        confirmationHref={(id) => confirmationHref(id, true)}
      />
    </div>
  );
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    conditionValues: access.conditionValues,
    conditionSources: view.conditionSources,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: detail,
    initialEntryId: fulfillmentEntry,
  });

  useEffect(() => {
    if (detail) heading.current?.focus();
  }, [detail, record.id]);

  useEffect(() => {
    if (detail && selectedLine && !fulfillmentPlacement)
      fallbackFulfillment.current?.focus();
  }, [detail, selectedLine, fulfillmentPlacement]);

  const fields = {
    [salesOrderStudioFieldIds.netValue]: (
      <OrderNet value={record.netValue ?? null} locale={locale} />
    ),
    [salesOrderStudioFieldIds.shippingStatus]: (
      <OrderIndicator
        value={record.shippingStatus ?? "unavailable"}
        locale={locale}
      />
    ),
    [salesOrderStudioFieldIds.availability]: (
      <OrderIndicator
        value={record.availability ?? "unavailable"}
        locale={locale}
      />
    ),
    [salesOrderStudioFieldIds.orderNumber]: orderRecordReference(record),
    [salesOrderStudioFieldIds.customerName]: record.customerName,
    [salesOrderStudioFieldIds.createdAt]: (
      <RecordDate
        value={record.createdAt}
        locale={locale}
        timezone={project.timezone}
      />
    ),
    [salesOrderStudioFieldIds.orderStatus]:
      record.state && labels.states[record.state],
    [salesOrderStudioFieldIds.currency]: record.currency,
    [salesOrderStudioFieldIds.promisedDeliveryOn]:
      record.promisedDeliveryOn && (
        <RecordDate
          value={record.promisedDeliveryOn}
          locale={locale}
          timezone="UTC"
        />
      ),
    [salesOrderStudioFieldIds.releaseStatus]: releaseLabel,
    [salesOrderStudioFieldIds.releaseRevision]: release?.revision,
    [salesOrderStudioFieldIds.releasedAt]: release?.releasedAt && (
      <RecordDate
        value={release.releasedAt}
        locale={locale}
        timezone={project.timezone}
      />
    ),
    [salesOrderStudioFieldIds.representativeReference]:
      representative &&
      (representative.status === "assigned" ? (
        <>
          <span>{representative.representativeName}</span>
          <span className="field-hint block">
            {L("Provisionsregel", "Commission rule")} {representative.ruleKey} ·{" "}
            {L("Version", "version")} {representative.ruleVersion}
          </span>
        </>
      ) : representative.status === "unassigned" ? (
        L("Bei Freigabe nicht zugeordnet", "Unassigned at release")
      ) : (
        L("Bei Freigabe nicht verfügbar", "Unavailable at release")
      )),
  };
  const fulfillment = (
    <div className="work-stack min-w-0" data-testid="sales-order-fulfillment">
      <OrderProcurementStatus
        status={procurement.status}
        selectedLine={selectedLine}
        purchaseQueue={purchaseQueue}
      />
      <SalesDirectFulfillmentStatus
        status={direct.status}
        blocked={
          directContext
            ? directFulfillmentBlockLabel(directContext.blockReason, L)
            : null
        }
        purchaseQueue={
          purchaseRead ? hrefOf("purchasing-direct-fulfillment") : undefined
        }
        purchaseDetail={purchasing?.access === "owner"}
        logisticsQueue={
          logisticsRead ? hrefOf("logistics-direct-fulfillment") : undefined
        }
        deliveryHref={(id) =>
          `${hrefOf("sales-record")}?kind=delivery&id=${encodeURIComponent(id)}`
        }
      />
    </div>
  );
  const replacementContent = record.replacements?.length ? (
    <section
      className="work-stack min-w-0"
      aria-label={L("Ersatzlieferungen", "Replacements")}
      data-testid="sales-order-replacements"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">
        {L("Ersatzlieferungen", "Replacements")}
      </h3>
      <CustomerReplacementList
        approvals={record.replacements}
        locale={locale}
        currentOrderId={record.id}
        salesRecordHref={hrefOf("sales-record")}
        returnHref={
          logisticsRead
            ? (id) => logisticsReturnHref(hrefOf("logistics"), id)
            : undefined
        }
      />
    </section>
  ) : null;
  const replacementPlacement = hasSalesOrderReplacementPlacement(
    layout,
    (node) => studioNodeReachable(node, access),
  );
  const serviceProofContent = hasServiceProofs && (
    <OrderServiceProofs
      resource={serviceProofs}
      allowDraft={write && !directSale}
      resumeOrders={detail && params.get(salesOrdersResume) === "1"}
    />
  );
  const runtime = (
    <StudioLayoutRuntime
      {...access}
      layout={layout}
      locale={locale}
      navigation={detail ? navigation : undefined}
      canWrite={() => false}
      renderField={(node, field) => (
        <dl
          className="record-detail min-w-0"
          data-testid={
            field.id === salesOrderStudioFieldIds.representativeReference
              ? "sales-order-representative-reference"
              : undefined
          }
        >
          <div className="min-w-0">
            <dt>{node.label ?? field.label[locale]}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {fields[field.id as keyof typeof fields] ?? "—"}
              {node.helpText && <p className="field-hint">{node.helpText}</p>}
            </dd>
          </div>
        </dl>
      )}
      renderComponent={(_node, component) => {
        switch (component.id) {
          case salesOrderStudioComponentIds.overview:
            return (
              <div className="work-stack min-w-0">
                {record.draftAddress && (
                  <dl className="record-detail">
                    <div className="min-w-0">
                      <dt>
                        {release?.source === "direct"
                          ? L(
                              "Bestätigte Auftragsadresse",
                              "Released order address",
                            )
                          : labels.draftAddress}
                      </dt>
                      <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                        {formattedSalesDocumentAddress({
                          ...record.draftAddress,
                          houseNumber: record.draftAddress.houseNumber ?? null,
                          extra: record.draftAddress.extra ?? null,
                          region: record.draftAddress.region ?? null,
                        })}
                        {"\n"}
                        {record.draftAddress.countryCode}
                      </dd>
                    </div>
                  </dl>
                )}
                <DocumentAddressDetails
                  addresses={record.documentAddresses}
                  L={L}
                />
                <DeliveryDetailsReadout
                  details={record.deliveryDetails}
                  L={L}
                />
                {(paymentMethod || paymentTerm) && (
                  <dl className="record-detail">
                    {paymentMethod && (
                      <div className="min-w-0">
                        <dt>{L("Zahlungsart", "Payment method")}</dt>
                        <dd className="[overflow-wrap:anywhere]">
                          {paymentMethod}
                        </dd>
                      </div>
                    )}
                    {paymentTerm && (
                      <div className="min-w-0">
                        <dt>{L("Zahlungsziel", "Payment term")}</dt>
                        <dd className="[overflow-wrap:anywhere]">
                          {paymentTerm}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
                {record.earlyPaymentDiscount && (
                  <dl className="record-detail">
                    <EarlyPaymentDiscountFields
                      discount={record.earlyPaymentDiscount}
                      locale={locale}
                    />
                  </dl>
                )}
              </div>
            );
          case salesOrderStudioComponentIds.workspaceSummary:
            return (
              <OrderRecordSummary
                record={record}
                paymentMethod={paymentMethod}
                paymentTerm={paymentTerm}
                L={L}
              />
            );
          case salesOrderStudioComponentIds.positions:
            return (
              <OrderPositions
                lines={record.lines}
                currency={record.currency}
                locale={locale}
                serviceOnly={record.serviceOnly === true}
              />
            );
          case salesOrderStudioComponentIds.documents:
            return (
              <div className="work-stack min-w-0">
                {documents.length > 0 && (
                  <OrderDocuments
                    documents={documents}
                    locale={locale}
                    regionRef={relatedRegion}
                  />
                )}
                {history}
              </div>
            );
          case salesOrderStudioComponentIds.deliveryShipping:
            return (
              <div className="work-stack min-w-0">
                {deliveries.length > 0 && (
                  <OrderDocuments
                    documents={deliveries}
                    locale={locale}
                    title={L("Lieferscheine", "Delivery notes")}
                  />
                )}
                {record.shippingStatus && (
                  <dl className="record-detail">
                    <div>
                      <dt>{L("Transport", "Transport")}</dt>
                      <dd>{fields[salesOrderStudioFieldIds.shippingStatus]}</dd>
                    </div>
                  </dl>
                )}
              </div>
            );
          case salesOrderStudioComponentIds.documentFlow:
            return <OrderDocumentFlow section="documentFlow" />;
          case salesOrderStudioComponentIds.documentFlowSources:
            return <OrderDocumentFlow section="documentFlowSources" />;
          case salesOrderStudioComponentIds.replacements:
            return replacementContent;
          case salesOrderStudioComponentIds.payments:
            return (
              <OrderDocuments documents={payments} locale={locale} payment />
            );
          case salesOrderStudioComponentIds.advance:
            return advance && <OrderAdvancePanel advance={advance} />;
          case salesOrderStudioComponentIds.processStatus:
            return processContent;
          case salesOrderStudioComponentIds.revisionHistory:
            return <OrderRevisionHistory orderId={record.id} />;
          case salesOrderStudioComponentIds.reservations:
            return (
              <OrderReservationPanel
                orderId={record.id}
                reference={orderRecordReference(record)}
              />
            );
          case salesOrderStudioComponentIds.fulfillmentReferences:
            return fulfillment;
          case salesOrderStudioComponentIds.serviceProofs:
            return serviceProofContent;
          case salesOrderStudioComponentIds.milestoneBilling:
            return <MilestoneBillingProjection items={milestoneItems} />;
          default:
            return null;
        }
      }}
    />
  );
  const invoices = documents.filter(({ kind }) => kind === "invoice");
  const delivery = deliveries.length === 1 ? deliveries[0] : undefined;
  const invoice = invoices.length === 1 ? invoices[0] : undefined;
  const { pending, delivered, progress } = orderProgress(record.lines);
  const work = useSalesWork();
  // Preserve native retry messages when navigating back to an unfinished operation.
  const reservation = work.read<{ status: string } | undefined>(
    `order-reservation:${record.id}`,
    "attempt",
    undefined,
  );
  const resumeAction =
    write &&
    goodsFulfillment &&
    Boolean(
      (inventoryRead && reservation && reservation.status !== "confirmed") ||
      work.read(`order-delivery:${record.id}`, "attempt", undefined),
    );
  const billableProofs = (serviceProofs.data?.proofs ?? []).filter(({ availableToInvoice }) =>
    hasSalesQuantity(availableToInvoice),
  );
  const proof = billableProofs.length === 1 ? billableProofs[0] : undefined;
  const [invoiceVisit, setInvoiceVisit] = useState<string>();
  const rememberOrderForInvoice = () => {
    const visit = beforeOpenConfirmation?.() ?? params.get(salesOrdersVisit);
    if (visit) setInvoiceVisit(visit);
  };
  const withOrderInvoiceOrigin = (href: string, navigationVisit?: string) => {
    const [path, query] = href.split("?", 2);
    const origin = new URLSearchParams(query);
    origin.set("order", record.id);
    origin.set("orderBilling", "1");
    if (!detail || params.get(salesOrdersResume) === "1")
      origin.set(salesOrdersResume, "1");
    const visit = navigationVisit ?? invoiceVisit ?? params.get(salesOrdersVisit);
    if (visit) origin.set(salesOrdersVisit, visit);
    return `${path}?${origin}`;
  };
  // Keep the dialog in place while the native resource refreshes after a conflict.
  const [recording, setRecording] = useState(false);
  const canRecord =
    recording ||
    Boolean(work.read(`order-service-proof:${record.id}`, "attempt", null)) ||
    Boolean(
      serviceProofs.data?.canRecord &&
      serviceProofs.data.lines.some((line) =>
        hasSalesQuantity(line.availableToPerform),
      ),
    );
  const contextPath =
    write &&
    !directSale &&
    !noChargeReplacement &&
    delivery &&
    releasedOrder
      ? `${financePath(project.id)}/sales/deliveries/${delivery.id}/invoice-draft-context`
      : null;
  const context = useResource<SalesInvoiceDraftContext>(contextPath);
  const billing =
    delivery && contextPath && context.path === contextPath && !context.loading
      ? deliveryBillingState(delivery, write, context.data)
      : null;
  const canBillFromOrder = releasedOrder && write && !directSale && !noChargeReplacement;
  const selectBillingSources = canBillFromOrder &&
    (deliveries.length > 1 || billableProofs.length > 1 ||
      (deliveries.length > 0 && billableProofs.length > 0));
  const singleDeliveryBillable = !selectBillingSources &&
    (billing === "open" || billing === "partial");
  const showInvoiceSources = releasedOrder && !directSale && !noChargeReplacement &&
    (deliveries.length > 0 || (serviceProofs.data?.proofs.length ?? 0) > 0);
  const dirty = useSyncExternalStore(
    work.subscribe,
    () =>
      work
        .tabs()
        .some(
          (tab) =>
            tab.key === `order:${record.id}` && (tab.dirty || tab.saving),
        ),
    () => false,
  );
  const plan = orderHeaderPlan(record, {
    dirty,
    write,
    canReserve: hasReservations,
    canRecord,
    canBillService: Boolean(proof && !selectBillingSources),
    selectBillingSources,
    singleInvoice: Boolean(invoice),
    reviewDocuments:
      hasHistoryPlacement && (deliveries.length > 1 || invoices.length > 1),
    singleDelivery: Boolean(delivery),
    billing:
      contextPath && context.errorPath === contextPath && context.error
        ? "error"
        : billing === "readOnly" || billing === "noCharge"
          ? null
          : billing,
  });
  const canAmend =
    write && !directSale && !noChargeReplacement &&
    record.orderChangeAvailable === true && record.orderVersion !== undefined;
  const quickPrimary =
    plan.primary ??
    (onEditQuick && write && record.state === "draft" ? "edit" : null);
  const actions = {
    edit:
      write &&
      record.state === "draft" &&
      (onEditQuick ? (
        <Button type="button" size="sm" variant="outline" onClick={onEditQuick}>
          {L("Entwurf schnell bearbeiten", "Edit draft in quick view")}
        </Button>
      ) : (
        (detail || dirty) && (
          <Button asChild size="sm">
            <CustomerSalesDocumentLink
              href={orderDraftHref(
                hrefOf("sales-record"),
                "edit",
                record.id,
                params.get(salesOrdersResume) === "1",
                undefined,
                directSale,
              )}
            >
              {labels.editDraft}
            </CustomerSalesDocumentLink>
          </Button>
        )
      )),
    direct: directSale && (
      <ImmediateSaleAction
        key={record.id}
        orderId={record.id}
        expectedVersion={record.revision ?? record.orderVersion}
        canWrite={write}
        resumeOrders={mode === "quick" || params.get(salesOrdersResume) === "1"}
        onChanged={onUpdated ?? (() => undefined)}
      />
    ),
    confirmation: !directSale && !noChargeReplacement && (
      <OrderConfirmationActions
        key={record.id}
        record={record}
        confirmationHref={confirmationHref}
        canWrite={write}
        onChange={onUpdated ?? (() => undefined)}
      />
    ),
    revision: canAmend && (
      <OrderRevisionActions
        record={record}
        canWrite={write}
        editing={revisionEditor === record.id}
        onAmend={() => setRevisionEditor(record.id)}
        onChange={onUpdated ?? (() => undefined)}
      />
    ),
    milestone: !directSale &&
      !noChargeReplacement &&
      write &&
      milestoneBilling.view && (
        <OrderMilestoneBillingActions
          key={record.id}
          resource={milestoneBilling}
          orderId={record.id}
          resumeOrders={
            mode === "quick" || params.get(salesOrdersResume) === "1"
          }
          onLinked={() => {
            serviceProofs.refresh();
            onUpdated?.();
          }}
        />
      ),
    service: !directSale && !noChargeReplacement && hasServiceProofs && (
      <OrderServiceRecording
        open={recording}
        setOpen={setRecording}
        orderId={record.id}
        resource={serviceProofs}
        canWrite={write}
        onRecorded={onUpdated ?? serviceProofs.refresh}
      />
    ),
    advance: advance && (
      <OrderAdvanceActions
        key={`${project.id}:${record.id}`}
        advance={advance}
        orderId={record.id}
        orderVersion={record.orderVersion}
        onChanged={onUpdated ?? (() => undefined)}
      />
    ),
    process: process && write && (
      <OrderProcessActions
        profile={process}
        orderId={record.id}
        expectedVersion={record.orderVersion ?? record.revision}
        directSale={directSale}
        onChanged={onUpdated ?? (() => undefined)}
      />
    ),
    discount: discountApproval && (
      <DiscountApprovalControls
        approval={discountApproval}
        disabled={!write || dirty}
        onRequested={() => onUpdated?.()}
        onRefresh={onUpdated}
      />
    ),
    followup: deliveryFollowup && onUpdated && (
      <DeliveryFollowupActions
        key={deliveryFollowup.id}
        orderId={record.id}
        followup={deliveryFollowup}
        canWrite={write && inventoryRead}
        onChanged={onUpdated}
      />
    ),
    procurement: hasFulfillment && write && (
      <OrderProcurementAction
        path={procurement.path}
        view={procurementView}
        selectedLine={selectedLine}
        purchaseQueue={purchaseQueue}
        onBooked={() => {
          procurement.status.refresh();
          direct.status.refresh();
        }}
      />
    ),
    supplier: hasFulfillment &&
      write &&
      directContext?.canRequest &&
      directContext.country && (
        <SalesDirectFulfillmentAction
          path={direct.path}
          expectedVersion={directContext.expectedVersion}
          country={directContext.country}
          address={directContext.address}
          locale={locale}
          refreshOrder={() => {
            direct.status.refresh();
            onUpdated?.();
          }}
        />
      ),
    delivery: goodsFulfillment && (
      <DeliveryAssistantAction
        orderId={record.id}
        eligible={deliveryAvailable}
        canWrite={write}
        rememberOrder={beforeOpenConfirmation}
        blockedReason={
          plan.blocker === "advance" ||
          plan.blocker === "held" ||
          plan.blocker === "unavailable"
            ? orderBlockers[plan.blocker][locale === "de" ? 0 : 1]
            : record.state === "draft"
              ? L("Gib den Auftrag vor der Lieferung frei.", "Release the order before preparing delivery.")
              : undefined
        }
        preparedDraft={
          deliveryAvailable &&
          inventoryRead &&
          deliveryFollowup?.status === "prepared" &&
          deliveryFollowup.orderVersion === record.orderVersion
            ? deliveryFollowup.draft
            : undefined
        }
        onChange={onUpdated ?? (() => undefined)}
      />
    ),
    reservation: goodsFulfillment && (
      <OrderReservationActions
        orderId={record.id}
        canAccess={write && inventoryRead}
        canStart={hasReservations && record.state === "open"}
        onChange={onUpdated ?? (() => undefined)}
      />
    ),

    createInvoice: selectBillingSources ? (
      <OrderInvoiceSources
        base={financePath(project.id)}
        recordHref={hrefOf("sales-record")}
        orderId={record.id}
        deliveries={deliveries}
        proofs={billableProofs}
        withOrderOrigin={withOrderInvoiceOrigin}
        rememberOrder={rememberOrderForInvoice}
      />
    ) : delivery && singleDeliveryBillable && (
      <Button asChild size="sm">
        <AppLink
          href={withOrderInvoiceOrigin(newInvoiceDraftHref(hrefOf("sales-record"), delivery.id))}
          onNavigate={(event) => {
            if (!beforeOpenConfirmation) return;
            event.preventDefault();
            router.push(withOrderInvoiceOrigin(
              newInvoiceDraftHref(hrefOf("sales-record"), delivery.id),
              beforeOpenConfirmation(),
            ));
          }}
        >
          {L("Rechnungsentwurf erstellen", "Create invoice draft")}
        </AppLink>
      </Button>
    ),
    serviceInvoice: canBillFromOrder && proof && !selectBillingSources && (
      <Button asChild size="sm">
        <AppLink
          href={withOrderInvoiceOrigin(newServiceInvoiceDraftHref(
            hrefOf("sales-record"),
            proof.id,
            proof.orderId,
          ))}
          onNavigate={(event) => {
            if (!beforeOpenConfirmation) return;
            event.preventDefault();
            router.push(withOrderInvoiceOrigin(
              newServiceInvoiceDraftHref(hrefOf("sales-record"), proof.id, proof.orderId),
              beforeOpenConfirmation(),
            ));
          }}
        >
          {L("Leistung abrechnen", "Invoice service")}
        </AppLink>
      </Button>
    ),
    documents: (
      <Button
        type="button"
        size="sm"
        onClick={() => {
          navigation.activateComponent(salesOrderStudioComponentIds.documents);
          requestAnimationFrame(() => relatedRegion.current?.focus());
        }}
      >
        {L("Belege prüfen", "Review documents")}
      </Button>
    ),
    deliveryLink: delivery && (
      <Button asChild size="sm">
        <CustomerSalesDocumentLink
          href={deliveryRecordHref(hrefOf("sales-record"), delivery.id)}
        >
          {L("Lieferschein öffnen", "Open delivery note")}
        </CustomerSalesDocumentLink>
      </Button>
    ),
    invoice: invoice && (
      <Button asChild size="sm">
        <CustomerSalesDocumentLink
          href={invoiceRecordHref(hrefOf("sales-record"), invoice.id)}
        >
          {L("Rechnung öffnen", "Open invoice")}
        </CustomerSalesDocumentLink>
      </Button>
    ),
  };
  const secondary = (name: keyof typeof actions) =>
    name !== quickPrimary && actions[name];
  const paymentStates = invoices.map(({ paymentStatus, settlement }) => {
    if (paymentStatus) return labels.payment[paymentStatus];
    switch (settlement?.status) {
      case "paid":
        return labels.payment.settled;
      case "partially_paid":
        return labels.payment.partially_paid;
      case "unpaid":
        return labels.payment.open;
      case "not_posted":
        return L("Nicht gebucht", "Not posted");
      case "not_required":
        return L("Entfällt", "Not required");
      case "corrected":
        return L("Korrigiert", "Corrected");
      default:
        return L("Nicht verfügbar", "Unavailable");
    }
  });
  const facts: { label: string; value: React.ReactNode }[] = [
    {
      label: L("Auftragsdatum", "Order date"),
      value: fields[salesOrderStudioFieldIds.createdAt],
    },
    ...(record.promisedDeliveryOn
      ? [
          {
            label: L("Liefertermin", "Delivery date"),
            value: fields[salesOrderStudioFieldIds.promisedDeliveryOn],
          },
        ]
      : []),
    {
      label: L("Nettowert", "Net value"),
      value: fields[salesOrderStudioFieldIds.netValue],
    },
  ];
  if (detail && record.orderTotals) {
    const { tax, gross, currency } = record.orderTotals;
    facts.push(
      {
        label: L("Steuerbetrag", "Tax amount"),
        value: formatExactMoney(parseAmount(tax, 6).toString(), currency, locale),
      },
      {
        label: L("Bruttowert", "Gross value"),
        value: formatExactMoney(parseAmount(gross, 6).toString(), currency, locale),
      },
    );
  }
  const canceled =
    record.state === "closed" &&
    record.lines.length > 0 &&
    record.lines.every(
      ({ canceled, quantity }) =>
        canceled !== undefined && compareSalesQuantities(canceled, quantity) === 0,
    );
  if (detail && (releasedOrder || !write)) {
    const status = !write
      ? L("Schreibrecht im Verkauf erforderlich", "Sales write access required")
      : canceled
        ? L("Storniert · Belegwerte gesperrt", "Cancelled · document values locked")
        : record.state === "closed"
          ? L("Geschlossen · Belegwerte gesperrt", "Closed · document values locked")
          : canAmend
            ? L(
                "Freigegeben · offene Positionen über Auftragsänderung bearbeiten",
                "Released · eligible changes via Amend order",
              )
            : L(
                "Freigegeben · Belegwerte gesperrt",
                "Released · document values locked",
              );
    facts.push({
      label: L("Bearbeitungsstatus", "Editing status"),
      value: <span data-testid="sales-order-editing-status">{status}</span>,
    });
  }
  if (releasedOrder && goodsFulfillment && (pending || delivered)) {
    facts.push({
      label: L("Lieferung", "Delivery"),
      value: (
        <Badge tone={pending ? (delivered ? "warning" : "neutral") : "success"}>
          {pending
            ? delivered
              ? L("Teilgeliefert", "Partly delivered")
              : L("Ausstehend", "Pending")
            : L("Geliefert", "Delivered")}
          {progress &&
            ` · ${displaySalesQuantity(progress.done, locale)}/${displaySalesQuantity(progress.total, locale)}`}
        </Badge>
      ),
    });
    if (
      pending &&
      record.availability &&
      record.availability !== "not_applicable"
    )
      facts.push({
        label: L("Verfügbarkeit", "Availability"),
        value: fields[salesOrderStudioFieldIds.availability],
      });
  }
  if (hasReservations && pending) {
    const reserved = record.lines.filter(
      (line) => !line.requiresServiceProof && hasSalesQuantity(line.reserved),
    );
    if (reserved.length)
      facts.push({
        label: L("Reservierung", "Reservation"),
        value:
          reserved.length === 1 && reserved[0]?.reserved !== undefined
            ? [
                displaySalesQuantity(reserved[0].reserved, locale),
                reserved[0].unitSnapshot?.unitCode ?? reserved[0].unit,
              ]
                .filter(Boolean)
                .join(" ")
            : L(`${reserved.length} Positionen`, `${reserved.length} lines`),
      });
  }
  if (record.shippingStatus)
    facts.push({
      label: L("Transport", "Transport"),
      value: fields[salesOrderStudioFieldIds.shippingStatus],
    });
  if (releasedOrder && !noChargeReplacement && !directSale) {
    facts.push({
      label: L("Rechnungen", "Invoices"),
      value: invoices.length ? String(invoices.length) : L("Keine", "None"),
    });
    if (payments.length)
      facts.push({
        label: L("Zahlung", "Payment"),
        value: [...new Set(paymentStates)].join(" · "),
      });
  }
  if (canAmend && revisionEditor === record.id && record.orderVersion) {
    return (
      <OrderDirectRevision
        key={record.id}
        record={{ ...record, orderVersion: record.orderVersion }}
        canWrite={write}
        quick={!detail}
        navigationActions={navigationActions}
        onClose={() => {
          setRevisionEditor(undefined);
          requestAnimationFrame(() => heading.current?.focus());
        }}
        onUpdated={() => {
          setRevisionEditor(undefined);
          onUpdated?.();
        }}
      />
    );
  }
  return (
    <div className="work-stack min-w-0">
      <DocumentHeader
        kind="order"
        initiallyExpanded={resumeAction}
        quick={!detail}
        reference={orderRecordReference(record)}
        headingRef={heading}
        customer={record.customerName}
        badges={
          <>
            {record.state && (
              <Badge>
                {canceled
                  ? L("Storniert", "Cancelled")
                  : labels.states[record.state]}
              </Badge>
            )}
            {directSale && <Badge>{L("Direktverkauf", "Direct sale")}</Badge>}
            {noChargeReplacement && (
              <Badge>{L("Kostenfreier Ersatz", "No-charge replacement")}</Badge>
            )}
            {release && <Badge tone="success">{releaseLabel}</Badge>}
          </>
        }
        facts={facts}
        primary={quickPrimary && actions[quickPrimary]}
        primaryPurpose={
          quickPrimary === "confirmation" && release
            ? "output"
            : quickPrimary &&
                [
                  "delivery",
                  "advance",
                  "direct",
                  "service",
                  "serviceInvoice",
                  "createInvoice",
                  "invoice",
                  "deliveryLink",
                  "documents",
                ].includes(quickPrimary)
              ? "followup"
              : undefined
        }
        openRecord={
          <>
            {onEditQuick && secondary("edit")}
            {detail && actions.revision}
            {openFull}
          </>
        }
        blocker={
          plan.blocker && orderBlockers[plan.blocker][locale === "de" ? 0 : 1]
        }
        groups={[
          {
            id: "edit",
            content: (
              <>
                {!onEditQuick && secondary("edit")}
                {!detail && actions.revision}
                {actions.process}
                {record.state === "draft" && secondary("confirmation")}
              </>
            ),
          },
          {
            id: "followup",
            content: (
              <>
                {record.source?.kind === "offer" && (
                  <Button asChild size="sm" variant="outline">
                    <AppLink
                      href={offerRecordHref(hrefOf("sales-record"), {
                        id: record.source.id,
                        mode: "open",
                        resume: true,
                      })}
                    >
                      {L("Quellangebot öffnen", "Open source offer")} · {record.source.reference}
                    </AppLink>
                  </Button>
                )}
                {secondary("direct")}
                {secondary("delivery")}
                <WorkflowStartAction
                  canWrite={
                    write && goodsFulfillment && !noChargeReplacement && !canceled
                  }
                  orders={[{ id: record.id, label: orderRecordReference(record) }]}
                />
                {actions.followup}
                {secondary("service")}
                {secondary("createInvoice")}
                {secondary("serviceInvoice")}
                {showInvoiceSources && !selectBillingSources && (
                  <OrderInvoiceSources
                    base={financePath(project.id)}
                    recordHref={hrefOf("sales-record")}
                    orderId={record.id}
                    deliveries={deliveries}
                    proofs={canBillFromOrder ? billableProofs : []}
                    withOrderOrigin={withOrderInvoiceOrigin}
                    rememberOrder={rememberOrderForInvoice}
                    reviewOnly={!canBillFromOrder}
                    label={L("Rechnungsquellen prüfen", "Review invoice sources")}
                  />
                )}
                {write && !directSale && !noChargeReplacement && !showInvoiceSources && (
                  <p className="text-ods-label text-muted-foreground">
                    {!releasedOrder
                      ? L("Zur Abrechnung zuerst den Auftrag freigeben.", "Release the order before invoicing.")
                      : goodsFulfillment
                        ? L("Zur Abrechnung zuerst einen Lieferschein buchen oder einen Leistungsnachweis erfassen.", "Book a delivery note or record a service proof before invoicing.")
                        : L("Zur Abrechnung zuerst einen Leistungsnachweis erfassen.", "Record a service proof before invoicing.")}
                  </p>
                )}
                {(deliveries.length > 1 || invoices.length > 1) && hasHistoryPlacement && secondary("documents")}
                {actions.milestone}
                {secondary("advance")}
                {secondary("deliveryLink")}
                {secondary("invoice")}
              </>
            ),
          },
          {
            id: "output",
            content: (
              <>
                {record.state !== "draft" && secondary("confirmation")}
                {history && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (hasHistoryPlacement)
                        navigation.activateComponent(
                          salesOrderStudioComponentIds.documents,
                        );
                      requestAnimationFrame(() =>
                        confirmationHistoryRegion.current?.focus(),
                      );
                    }}
                  >
                    {L("Bestätigungen ansehen", "View confirmation history")}
                  </Button>
                )}
              </>
            ),
          },
          {
            id: "more",
            content: (
              <>
                {secondary("discount")}
                {secondary("reservation")}
                {actions.procurement}
                {actions.supplier}
                {record.state === "draft" && (
                  <OrderTechnicalDetails
                    id={record.id}
                    reference={record.reference}
                  />
                )}
              </>
            ),
          },
        ]}
        studio={
          <>
            <ErpStudioLayoutTools
              projectId={project.id}
              locale={locale}
              viewKey={view.key}
              returnTo={recordReturnTo}
              active={studio.active}
            />
            {detail && studio.active && (
              <StudioProfilePicker projectId={project.id} locale={locale} />
            )}
          </>
        }
      />
      <OrderDeliveryBookingResult record={record} />
      {releasedOrder && goodsFulfillment && (
        <OrderShippingReadiness record={record} canWrite={write} />
      )}
      {detail ? (
        <RecordWorkspace navigation={navigation.rail}>
          {runtime}
        </RecordWorkspace>
      ) : (
        <>
          {record.deliveryDetails?.dispatchInstructions && (
            <OrderDispatchNote
              value={record.deliveryDetails.dispatchInstructions}
              L={L}
            />
          )}
          {runtime}
        </>
      )}
      {documentFlowSections
        .filter(
          (section) =>
            !hasSalesOrderDocumentFlowPlacement(layout, section, (node) =>
              studioNodeReachable(node, access),
            ),
        )
        .map((section) => (
          <OrderDocumentFlowFallback
            key={section}
            section={section}
            initialOpen={detail && params.get("studioSection") === section}
          />
        ))}
      {advance &&
        !hasSalesOrderAdvancePlacement(layout, (node) =>
          studioNodeReachable(node, access),
        ) && <OrderAdvanceFallback advance={advance} />}
      {processContent &&
        !hasSalesOrderProcessStatusPlacement(layout, (node) =>
          studioNodeReachable(node, access),
        ) && (
          <OrderProcessStatusFallback
            locale={locale}
            initialOpen={
              detail && params.get("studioSection") === "processStatus"
                ? true
                : undefined
            }
          >
            {processContent}
          </OrderProcessStatusFallback>
        )}
      {!hasHistoryPlacement && history}
      {replacementContent && !replacementPlacement && (
        <details className="work-stack min-w-0">
          <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
            {L("Ersatzlieferungen", "Replacements")}
          </summary>
          {replacementContent}
        </details>
      )}
      {release &&
        !noChargeReplacement &&
        !hasSalesOrderRevisionHistoryPlacement(layout) && (
          <OrderRevisionHistory orderId={record.id} fallback />
        )}
      {hasReservations && !hasSalesOrderReservationPlacement(layout) && (
        <OrderReservationPanel
          orderId={record.id}
          reference={orderRecordReference(record)}
          fallback
        />
      )}
      {serviceProofContent && !hasSalesOrderServiceProofPlacement(layout) && (
        <details
          className="work-stack min-w-0"
          open={params.get("studioSection") === "serviceProofs" || undefined}
        >
          <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
            {L("Leistungsnachweise", "Service proofs")}
          </summary>
          {serviceProofContent}
        </details>
      )}
      {hasFulfillment && !fulfillmentPlacement && (
        <section
          className="work-stack min-w-0"
          ref={fallbackFulfillment}
          tabIndex={-1}
          aria-label={L(
            "Beschaffung und Direktversand",
            "Purchasing and dropshipping",
          )}
        >
          {fulfillment}
        </section>
      )}
    </div>
  );
}

function OrderPositions({
  lines,
  currency,
  locale,
  serviceOnly,
}: {
  lines: SalesRecord["lines"];
  currency?: string;
  locale: Locale;
  serviceOnly: boolean;
}) {
  const labels = copy[locale];
  const hasPerformed = lines.some(({ performed }) => performed !== undefined);
  const visibleColumns = columns.filter((column) => {
    if (column === "performed") return hasPerformed;
    return !serviceOnly || (column !== "reserved" && column !== "delivered");
  });
  const showTaxRate = lines.some(
    ({ taxBasisPoints }) => taxBasisPoints !== undefined,
  );
  const percentage = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  if (!lines.length) return <Empty title={labels.emptyPositions} />;
  return (
    <div
      className={`table-wrap max-w-full ${styles.positions}`}
      role="region"
      aria-label={labels.positions}
      tabIndex={0}
    >
      <table className="table-plain-head" aria-label={labels.positions}>
        <thead>
          <tr>
            <th scope="col">{labels.position}</th>
            <th scope="col">{labels.description}</th>
            {visibleColumns.map((column) => (
              <th scope="col" className="text-right" key={column}>
                {labels[column]}
              </th>
            ))}
            {showTaxRate && (
              <th scope="col" className="text-right">
                {labels.taxRate}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const unit = line.unitSnapshot?.unitCode ?? line.unit;
            const unitNet = line.unitNet !== undefined && currency
              ? formatExactMoney(parseAmount(line.unitNet, 6).toString(), currency, locale)
              : line.unitNet;
            return (
              <tr key={line.id ?? index}>
                <th scope="row">{line.position ?? index + 1}</th>
                <td className="min-w-[calc(var(--ods-space-64)+var(--ods-space-64))] [overflow-wrap:anywhere]">
                  {line.articleNumber && (
                    <small className="block">
                      {locale === "de" ? "Art.-Nr." : "Item no."} {line.articleNumber}
                    </small>
                  )}
                  {line.articleName &&
                    line.articleName.trim() !== line.description.trim() && (
                      <div className="[font-weight:var(--ods-weight-medium)]">{line.articleName}</div>
                    )}
                  <div>{line.description}</div>
                  <SalesQuantityBasis
                    snapshot={line.unitSnapshot}
                    locale={locale}
                  />
                </td>
                {visibleColumns.map((column) => {
                  const value = line[column];
                  const hidden =
                    value === undefined ||
                    (line.requiresServiceProof &&
                      (column === "reserved" || column === "delivered"));
                  const quantityUnit =
                    !hidden && (column === "quantity" || column === "performed")
                      ? unit
                      : null;
                  const display = hidden
                    ? "—"
                    : column === "unitNet"
                      ? unitNet
                      : displaySalesQuantity(value, locale);
                  return (
                    <td key={column} className="whitespace-nowrap text-right tabular-nums">
                      {display}{quantityUnit && ` ${quantityUnit}`}
                    </td>
                  );
                })}
                {showTaxRate && (
                  <td className="whitespace-nowrap text-right tabular-nums">
                    {line.taxBasisPoints === undefined
                      ? "—"
                      : percentage.format(line.taxBasisPoints / 10_000)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OrderDocuments({
  documents,
  locale,
  regionRef,
  title,
  payment = false,
}: {
  documents: DocumentReference[];
  locale: Locale;
  regionRef?: React.Ref<HTMLDivElement>;
  title?: string;
  payment?: boolean;
}) {
  const labels = copy[locale];
  const { hrefOf } = useShell();
  const returnsHref = useLogisticsReturnsHref();
  const visible = returnsHref
    ? documents
    : documents.filter(({ kind }) => kind !== "return");
  const tableTitle = title ?? (payment ? labels.payments : labels.documents);
  return (
    <div
      ref={regionRef}
      className="table-wrap max-w-full"
      role="region"
      aria-label={tableTitle}
      tabIndex={0}
    >
      <table className="table-plain-head" aria-label={tableTitle}>
        <thead>
          <tr>
            <th scope="col">{labels.document}</th>
            <th scope="col">{labels.date}</th>
            {payment && <th scope="col">{labels.payments}</th>}
          </tr>
        </thead>
        <tbody>
          {visible.map((document) => {
            const DocumentLink =
              document.kind === "return" || document.kind === "confirmation"
                ? AppLink
                : CustomerSalesDocumentLink;
            const href =
              document.kind === "return" && returnsHref
                ? logisticsReturnHref(returnsHref, document.id)
                : `${hrefOf("sales-record")}?${new URLSearchParams({ kind: document.kind, id: document.id })}`;
            return (
              <tr key={`${document.kind}:${document.id}`}>
                <th
                  scope="row"
                  className="min-w-[calc(var(--ods-space-64)+var(--ods-space-32))] whitespace-normal [overflow-wrap:anywhere]"
                >
                  <DocumentLink className="text-link" href={href}>
                    {labels.kinds[document.kind]} {document.reference}
                  </DocumentLink>
                </th>
                <td className="whitespace-nowrap">
                  {document.documentDate ? (
                    <RecordDate value={document.documentDate} locale={locale} />
                  ) : (
                    "—"
                  )}
                </td>
                {payment && (
                  <td className="min-w-[calc(var(--ods-space-64)+var(--ods-space-64))] align-top">
                    {document.settlement ? (
                      <SalesInvoiceSettlementPanel
                        settlement={document.settlement}
                      />
                    ) : document.paymentStatus ? (
                      <Badge>{labels.payment[document.paymentStatus]}</Badge>
                    ) : null}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
