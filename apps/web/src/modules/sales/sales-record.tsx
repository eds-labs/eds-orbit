"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button } from "@/components/ui/primitives";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { ErpPageStar } from "@/platform/erp/workspace";
import {
  BackToCustomerSales,
  CustomerSalesDocumentNavigation,
  customerSalesHistoryReturnHref,
  readCustomerSalesContext,
} from "@/platform/ui/partner-sales-navigation";
import { salesInvoiceDraftGroupInput } from "../../../../../packages/schemas/src/sales-invoice-draft";
import { salesRecordParams } from "../../../../../packages/schemas/src/sales-record";
import { salesOrderDraftParams } from "../../../../../packages/schemas/src/sales-order-draft";
import { useFinanceAccess } from "./access";
import {
  orderListResumeHref,
  salesBacklogResume,
  salesOrdersResume,
  salesOrdersVisit,
} from "./api";
import {
  DeliveryRecord,
  deliveryRecordHref,
  resumeDeliveries,
} from "./delivery-record";
import { InvoiceDraftRecord } from "./invoice-draft";
import {
  InvoiceRecord,
  resumeInvoices,
} from "./invoice-record";
import { OrderRecordContent } from "./order-record";
import { newOrderDraftTitle } from "./order-reference";
import { OrderConfirmationRecord } from "./order-confirmation-record";
import { OrderDraftRoute } from "./order-draft";
import { SalesWorkTabs } from "./work-tabs";
import { SalesOfferDetailRoute } from "./offer-record";
import { resumeOffers } from "./offer-links";
import styles from "./order-draft.module.css";

const labels = {
  de: {
    title: "Vertriebsbeleg",
    overview: "Vertriebsübersicht",
    unavailable: "Dieser Vertriebsbeleg ist für dich nicht verfügbar.",
    kind: {
      offer: "Angebot",
      order: "Auftrag",
      delivery: "Lieferschein",
      invoice: "Rechnung",
      confirmation: "Auftragsbestätigung",
    },
  },
  en: {
    title: "Sales document",
    overview: "Sales overview",
    unavailable: "This sales document is unavailable to you.",
    kind: {
      offer: "Offer",
      order: "Order",
      delivery: "Delivery note",
      invoice: "Invoice",
      confirmation: "Order confirmation",
    },
  },
};

export function SalesRecordView() {
  const { identity, locale, project, revision } = useWorkspace();
  const { hrefOf, modules } = useShell();
  const { write } = useFinanceAccess();
  const search = useSearchParams();
  const selected = salesRecordParams.safeParse({
    id: search.get("id")?.toLowerCase(),
    kind: search.get("kind"),
  });
  const mode = search.get("mode");
  const pickLists = selected.success && selected.data.kind === "order" && search.get("view") === "pick-lists";
  const directSale = search.get("directSale") === "1";
  const deliveryListHref =
    search.get(resumeDeliveries) === "1"
      ? `${hrefOf("sales-deliveries")}?${resumeDeliveries}=1`
      : undefined;
  const invoiceOrder = salesOrderDraftParams.safeParse({
    id: search.get("order")?.toLowerCase(),
  });
  const deliveryOrigin = salesOrderDraftParams.safeParse({
    id: search.get("fromDelivery")?.toLowerCase(),
  });
  const invoiceDeliveryHref = deliveryOrigin.success
    ? deliveryRecordHref(hrefOf("sales-record"), deliveryOrigin.data.id, true)
    : undefined;
  const invoiceOrderHref = invoiceOrder.success
    ? (() => {
        const query = new URLSearchParams({ kind: "order", id: invoiceOrder.data.id });
        if (!directSale && search.get("orderBilling") !== "1")
          query.set("studioSection", "serviceProofs");
        if (search.get(salesOrdersResume) === "1") {
          query.set(salesOrdersResume, "1");
          const visit = search.get(salesOrdersVisit);
          if (visit) query.set(salesOrdersVisit, visit);
        }
        return `${hrefOf("sales-record")}?${query}`;
      })()
    : undefined;
  const requestedWork = salesOrderDraftParams.safeParse({
    id: search.get("work")?.toLowerCase(),
  });
  const workId = requestedWork.success ? requestedWork.data.id : undefined;
  const createOrder =
    search.get("kind") === "order" && mode === "create" && !search.has("id");
  const orderId =
    selected.success && selected.data.kind === "order"
      ? selected.data.id
      : undefined;
  const editOrder = Boolean(orderId && mode === "edit");
  const sales = modules.find(({ id }) => id === "sales");
  const allowed =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const customerContext = allowed
    ? readCustomerSalesContext(search)
    : undefined;
  const customerSalesReturn = customerContext
    ? customerSalesHistoryReturnHref(hrefOf("sales-customers"), customerContext)
    : undefined;
  const withinCustomerSales = (record: ReactNode) => (
    <CustomerSalesDocumentNavigation context={customerContext}>
      {record}
    </CustomerSalesDocumentNavigation>
  );
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const updateVisibility = () =>
      setVisible(document.visibilityState === "visible");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const createOffer =
    search.get("kind") === "offer" && mode === "create" && !search.has("id");
  if (createOffer || (selected.success && selected.data.kind === "offer")) {
    return (
      <SalesOfferDetailRoute
        id={selected.success ? selected.data.id : undefined}
        workId={workId}
        editing={createOffer || mode === "edit"}
        openDraft={mode === "open"}
        resume={search.get(resumeOffers) === "1"}
        customerSalesReturn={customerSalesReturn}
        allowed={Boolean(allowed && (!createOffer || write))}
      />
    );
  }
  if (selected.success && selected.data.kind === "delivery") {
    return visible
      ? withinCustomerSales(
          <DeliveryRecord
            key={`${identity.user.id}:${project.workspaceId}:${project.id}:${sales?.access}:${revision}:${selected.data.id}`}
            id={selected.data.id}
            customerSalesReturn={customerSalesReturn}
            allowed={Boolean(allowed)}
          />,
        )
      : null;
  }
  if (selected.success && selected.data.kind === "confirmation") {
    return (
      <OrderConfirmationRecord
        id={selected.data.id}
        allowed={Boolean(allowed && visible)}
      />
    );
  }
  if (search.get("kind") === "invoice" && mode === "draft") {
    const id = selected.success ? selected.data.id : undefined;
    const delivery = salesOrderDraftParams.safeParse({
      id: search.get("delivery")?.toLowerCase(),
    });
    const deliveryIdsParam = search.get("deliveryIds");
    const group = salesInvoiceDraftGroupInput.safeParse({
      deliveryIds: deliveryIdsParam?.split(","),
    });
    const deliveryId =
      !search.has("id") &&
      !search.has("serviceProof") &&
      delivery.success &&
      (deliveryIdsParam === null ||
        (group.success && group.data.deliveryIds.includes(delivery.data.id)))
        ? delivery.data.id
        : undefined;
    const deliveryIds =
      deliveryId && group.success ? group.data.deliveryIds : undefined;
    const serviceProof = salesOrderDraftParams.safeParse({
      id: search.get("serviceProof")?.toLowerCase(),
    });
    const serviceProofId =
      !search.has("id") &&
      !search.has("delivery") &&
      deliveryIdsParam === null &&
      serviceProof.success
        ? serviceProof.data.id
        : undefined;
    return (
      <InvoiceDraftRecord
        key={`${identity.user.id}:${project.workspaceId}:${project.id}:${sales?.access}:${id ?? deliveryId ?? serviceProofId}:${deliveryIds?.join(",") ?? ""}`}
        id={id}
        deliveryId={deliveryId}
        deliveryIds={deliveryIds}
        serviceProofId={serviceProofId}
        mode="detail"
        allowed={Boolean(
          allowed && (id || ((deliveryId || serviceProofId) && write)),
        )}
        returnToDeliveryList={Boolean(deliveryListHref)}
        returnToDeliveryId={deliveryOrigin.success ? deliveryOrigin.data.id : undefined}
        returnToOrderId={
          invoiceOrder.success ? invoiceOrder.data.id : undefined
        }
        returnTo={
          invoiceOrderHref ??
          invoiceDeliveryHref ??
          deliveryListHref ??
          (deliveryId
            ? deliveryRecordHref(hrefOf("sales-record"), deliveryId, true)
            : `${hrefOf("sales-invoices")}?${resumeInvoices}=1`)
        }
      />
    );
  }
  if (selected.success && selected.data.kind === "invoice") {
    return visible
      ? withinCustomerSales(
          <InvoiceRecord
            key={`${identity.user.id}:${project.workspaceId}:${project.id}:${sales?.access}:${revision}:${selected.data.id}`}
            id={selected.data.id}
            allowed={Boolean(allowed)}
            deliveryListHref={deliveryListHref}
            deliveryHref={invoiceDeliveryHref}
            customerSalesReturn={customerSalesReturn}
            orderHref={invoiceOrderHref}
          />,
        )
      : null;
  }
  const copy = labels[locale];
  const returnToBacklog = Boolean(
    orderId && search.get(salesBacklogResume) === "1",
  );
  const returnToOrders = Boolean(
    (createOrder || orderId) && search.get(salesOrdersResume) === "1",
  );
  const autoEdit = Boolean(
    allowed && write && mode !== "review" && !search.has("procurementLine"),
  );
  const backActions = (
    <>
      <BackToCustomerSales href={customerSalesReturn} locale={locale} />
      {allowed && (
        <Button asChild size="sm" variant="outline">
          <AppLink
            href={
              pickLists
                ? `${orderListResumeHref(hrefOf("sales-orders"), search.get(salesOrdersVisit))}&view=pick-lists&erpView=pick-lists`
                : returnToBacklog
                ? `${hrefOf("sales-backlog")}?${salesBacklogResume}=1`
                : returnToOrders
                  ? orderListResumeHref(
                      hrefOf("sales-orders"),
                      search.get(salesOrdersVisit),
                    )
                  : hrefOf("sales")
            }
          >
            {pickLists
              ? locale === "de" ? "Zurück zu Picklisten" : "Back to pick lists"
              : returnToBacklog
              ? locale === "de"
                ? "Zurück zu Rückständen"
                : "Back to backlog"
              : returnToOrders
                ? locale === "de"
                  ? "Zurück zu Aufträgen"
                  : "Back to orders"
                : copy.overview}
          </AppLink>
        </Button>
      )}
    </>
  );
  return (
    <div className={`support-page ${styles.salesDocumentPage}`}>
      <PageHead
        title={
          pickLists
            ? locale === "de" ? "Picklisten" : "Pick lists"
            : createOrder
            ? newOrderDraftTitle(locale, directSale)
            : selected.success
              ? copy.kind[selected.data.kind]
              : copy.title
        }
        description=""
      >
        {pickLists && <ErpPageStar />}
        {backActions}
      </PageHead>
      {allowed && (
        <SalesWorkTabs
          compact
          activeKey={
            selected.success && selected.data.kind === "order"
              ? `order:${selected.data.id}`
              : createOrder
                ? `order:new:${workId ?? (directSale ? "immediate" : "direct")}`
                : undefined
          }
        />
      )}
      {createOrder ? (
        <OrderDraftRoute
          key={`${identity.user.id}:${project.id}:${workId ?? (directSale ? "immediate" : "direct")}`}
          directSale={directSale}
          workId={workId}
          initialCustomerId={z.uuid().safeParse(search.get("customer")).data}
          canWrite={Boolean(allowed && write)}
          navigationActions={backActions}
          resume={returnToOrders}
        />
      ) : !allowed || !orderId ? (
        <Alert>{copy.unavailable}</Alert>
      ) : (
        withinCustomerSales(
          <OrderRecordContent
            id={orderId}
            mode="detail"
            pickLists={pickLists}
            navigationActions={backActions}
            showRead={visible}
            renderDraft={
              autoEdit
                ? (draft, refresh) =>
                    !draft.immediateSale || editOrder ? (
                      <OrderDraftRoute
                        key={`${identity.user.id}:${project.id}:${orderId}`}
                        id={orderId}
                        canWrite
                        navigationActions={backActions}
                        directSale={draft.immediateSale === true}
                        resume={returnToOrders}
                        onReleased={refresh}
                      />
                    ) : null
                : undefined
            }
          />,
        )
      )}
    </div>
  );
}
