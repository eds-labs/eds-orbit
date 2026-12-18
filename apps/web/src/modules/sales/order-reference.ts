import type { Locale } from "@/lib/i18n";
import type { SalesOrderListItem } from "../../../../../packages/schemas/src/sales-order-list";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";

export function newOrderDraftTitle(locale: Locale, directSale: boolean) {
  if (directSale)
    return locale === "de"
      ? "Neuer Direktverkaufsentwurf"
      : "New direct sale draft";
  return locale === "de" ? "Neuer Auftragsentwurf" : "New order draft";
}

export function orderListReference(order: SalesOrderListItem) {
  return (
    (order.orderStatus === "draft" ? order.draftReference : undefined) ??
    order.orderNumber
  );
}

export function orderRecordReference(order: SalesRecord) {
  return (
    (order.state === "draft" ? order.draftReference : undefined) ??
    order.reference
  );
}
