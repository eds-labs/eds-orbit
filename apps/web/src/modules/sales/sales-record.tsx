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
import { salesBacklogResume, salesOrdersResume } from "./api";
import {
  DeliveryRecord,
  deliveryRecordHref,
  resumeDeliveries,
} from "./delivery-record";
import { InvoiceDraftRecord } from "./invoice-draft";
import {
  InvoiceRecord,
  resumeInvoices,
  serviceProofOrderHref,
} from "./invoice-record";
import { OrderRecordContent } from "./order-record";
import { OrderConfirmationRecord } from "./order-confirmation-record";
import { OrderDraftRoute } from "./order-draft";
import { SalesWorkTabs } from "./work-tabs";
import { SalesOfferDetailRoute } from "./offer-record";
import { resumeOffers } from "./offer-links";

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
  const directSale = search.get("directSale") === "1";
  const deliveryListHref =
    search.get(resumeDeliveries) === "1"
      ? `${hrefOf("sales-deliveries")}?${resumeDeliveries}=1`
      : undefined;
  const invoiceOrder = salesOrderDraftParams.safeParse({
    id: search.get("order")?.toLowerCase(),
  });
  const invoiceOrderHref = invoiceOrder.success
    ? directSale
      ? hrefOf("sales-record") +
        "?" +
        new URLSearchParams({
          kind: "order",
          id: invoiceOrder.data.id,
          ...(search.get(salesOrdersResume) === "1" && {
            [salesOrdersResume]: "1",
          }),
        })
      : serviceProofOrderHref(
          hrefOf("sales-record"),
          invoiceOrder.data.id,
          search.get(salesOrdersResume) === "1",
        )
    : undefined;
  const requestedWork = salesOrderDraftParams.safeParse({
    id: search.get("work")?.toLowerCase(),
  });
  const workId = requestedWork.success ? requestedWork.data.id : undefined;
  const createOrder =
    search.get("kind") === "order" && mode === "create" && !search.has("id");
  const editOrder =
    selected.success && selected.data.kind === "order" && mode === "edit";
  const draftEditor = createOrder || editOrder;
  const sales = modules.find(({ id }) => id === "sales");
  const allowed =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const customerContext = allowed ? readCustomerSalesContext(search) : undefined;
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
        returnToOrderId={
          invoiceOrder.success ? invoiceOrder.data.id : undefined
        }
        returnTo={
          invoiceOrderHref ??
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
            customerSalesReturn={customerSalesReturn}
            orderHref={invoiceOrderHref}
          />,
        )
      : null;
  }
  const copy = labels[locale];
  const returnToBacklog =
    !draftEditor &&
    selected.success &&
    selected.data.kind === "order" &&
    search.get(salesBacklogResume) === "1";
  const returnToOrders =
    (draftEditor || (selected.success && selected.data.kind === "order")) &&
    search.get(salesOrdersResume) === "1";
  const draftHeading = directSale
    ? createOrder
      ? locale === "de"
        ? "Neuer Direktverkauf"
        : "New direct sale"
      : locale === "de"
        ? "Direktverkauf bearbeiten"
        : "Edit direct sale"
    : createOrder
      ? locale === "de"
        ? "Neuer Auftrag"
        : "New order"
      : locale === "de"
        ? "Auftragsentwurf bearbeiten"
        : "Edit order draft";
  return (
    <div className="support-page">
      <PageHead
        title={
          draftEditor
            ? draftHeading
            : selected.success
              ? copy.kind[selected.data.kind]
              : copy.title
        }
        description=""
      >
        <BackToCustomerSales href={customerSalesReturn} locale={locale} />
        {allowed && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={
                returnToBacklog
                  ? `${hrefOf("sales-backlog")}?${salesBacklogResume}=1`
                  : returnToOrders
                    ? `${hrefOf("sales-orders")}?${salesOrdersResume}=1`
                    : hrefOf("sales")
              }
            >
              {returnToBacklog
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
      </PageHead>
      {allowed && (
        <SalesWorkTabs
          activeKey={
            selected.success && selected.data.kind === "order"
              ? `order:${selected.data.id}`
              : createOrder
                ? `order:new:${workId ?? (directSale ? "immediate" : "direct")}`
                : undefined
          }
        />
      )}
      {draftEditor ? (
        <OrderDraftRoute
          key={`${identity.user.id}:${project.id}:${editOrder ? selected.data.id : (workId ?? (directSale ? "immediate" : "direct"))}`}
          directSale={directSale}
          workId={createOrder ? workId : undefined}
          id={editOrder ? selected.data.id : undefined}
          initialCustomerId={
            createOrder ? z.uuid().safeParse(search.get("customer")).data : undefined
          }
          canWrite={Boolean(allowed && write)}
          resume={returnToOrders}
        />
      ) : !allowed || !selected.success ? (
        <Alert>{copy.unavailable}</Alert>
      ) : visible ? (
        withinCustomerSales(
          <OrderRecordContent id={selected.data.id} mode="detail" />,
        )
      ) : null}
    </div>
  );
}
