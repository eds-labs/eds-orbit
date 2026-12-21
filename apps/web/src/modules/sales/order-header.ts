import { addSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { hasSalesQuantity } from "./sales-position-values";

export const orderBlockers = {
  dirty: [
    "Im Entwurf gibt es ungespeicherte Änderungen. Öffne den Entwurf und speichere oder verwirf sie.",
    "The draft has unsaved changes. Open it to save or discard them.",
  ],
  readOnly: [
    "Nur Lesezugriff. Für Änderungen ist eine Schreibberechtigung im Verkauf erforderlich.",
    "Read-only access. Changes require Sales write access.",
  ],
  discount: [
    "Der Rabatt sperrt die Freigabe. Rabattfreigabe anfordern oder den Entwurf anpassen.",
    "A discount blocks release. Request approval or update the draft.",
  ],
  pending: [
    "Die Rabattfreigabe steht aus. Die zuständige Person muss den Antrag prüfen.",
    "Discount approval is pending. The approver needs to review the request.",
  ],
  advance: [
    "Vorkasse erforderlich. Vor der Lieferung eine aktuelle Anzahlung anfordern.",
    "Prepayment required. Request a current advance before delivery.",
  ],
  held: [
    "Vorkasse noch offen. Finance muss den Zahlungseingang prüfen und zuordnen.",
    "Prepayment outstanding. Finance needs to check and allocate the receipt.",
  ],
  unavailable: [
    "Die Vorkasse ist nicht bestätigt. Finance muss die Freigabe vor der Lieferung prüfen.",
    "Prepayment is unconfirmed. Finance must check clearance before delivery.",
  ],
  shortage: [
    "Der Bestand reicht nicht für alle offenen Mengen. Reservierungen und Beschaffungsbedarf prüfen.",
    "Stock is insufficient for all open quantities. Review reservations and purchasing needs.",
  ],
  review: [
    "Die Ware erfordert eine Prüfung. Die zulässigen Mengen in der Liefervorschau prüfen.",
    "The goods require review. Check eligible quantities in the delivery preview.",
  ],
  stock: [
    "Der Lagerbestand ist nicht einsehbar. Das Lager muss die Verfügbarkeit prüfen.",
    "Stock is unavailable. The warehouse must check availability.",
  ],
  history: [
    "Die abgerechneten Mengen sind unklar. Ursprünglichen Lieferschein prüfen.",
    "Invoiced quantities are uncertain. Review the original delivery note.",
  ],
  billing: [
    "Abrechenbare Mengen konnten nicht geladen werden. Lieferschein zur Prüfung öffnen.",
    "Could not load billable quantities. Open the delivery note to check.",
  ],
} as const;

type Plan = {
  primary:
    | "edit"
    | "confirmation"
    | "direct"
    | "discount"
    | "advance"
    | "delivery"
    | "reservation"
    | "service"
    | "serviceInvoice"
    | "createInvoice"
    | "invoice"
    | "deliveryLink"
    | "documents"
    | null;
  blocker?: keyof typeof orderBlockers;
};

export function orderProgress(lines: SalesRecord["lines"]) {
  const goods = lines.filter((line) => !line.requiresServiceProof);
  const pending = goods.some((line) => hasSalesQuantity(line.outstanding));
  const delivered = goods.some((line) => hasSalesQuantity(line.delivered));
  // One goods line has an unambiguous unit even when services share the order.
  const line = goods.length === 1 ? goods[0] : undefined;
  const progress =
    line &&
    delivered &&
    line.delivered !== undefined &&
    line.outstanding !== undefined
      ? {
          done: line.delivered,
          total: addSalesQuantities(line.delivered, line.outstanding),
        }
      : undefined;
  return { pending, delivered, progress };
}

export function orderHeaderPlan(
  record: SalesRecord,
  options: {
    write: boolean;
    dirty: boolean;
    canReserve: boolean;
    canRecord: boolean;
    canBillService: boolean;
    selectBillingSources?: boolean;
    singleInvoice: boolean;
    reviewDocuments: boolean;
    singleDelivery: boolean;
    billing: "open" | "partial" | "invoiced" | "historical" | "error" | null;
  },
): Plan {
  const {
    write,
    canReserve,
    canRecord,
    canBillService,
    singleInvoice,
    singleDelivery,
    billing,
  } = options;
  const {
    discountApproval: discount,
    orderAdvance: advance,
    immediateSale,
    state,
  } = record;
  if (!write)
    return { primary: singleInvoice ? "invoice" : null, blocker: "readOnly" };
  if (state === "draft") {
    if (options.dirty) return { primary: "edit", blocker: "dirty" };
    if (discount && discount.status !== "approved") {
      const pending = discount.status === "pending";
      return {
        primary:
          discount.canRequest || (pending && discount.request?.canDecide)
            ? "discount"
            : null,
        blocker: pending ? "pending" : "discount",
      };
    }
    if (record.revision === undefined) return { primary: null };
    return { primary: immediateSale ? "direct" : "confirmation" };
  }
  if (immediateSale) return { primary: "direct" };
  const pending = orderProgress(record.lines).pending;
  const canDeliver =
    state === "open" &&
    !record.serviceOnly &&
    pending &&
    (record.noChargeReplacement || record.orderChangeAvailable);
  if (canDeliver) {
    if (
      advance &&
      advance.status !== "no_request" &&
      advance.status !== "satisfied"
    ) {
      if (advance.canRequest && record.orderVersion)
        return { primary: "advance", blocker: "advance" };
      return {
        primary: advance.request && advance.canReadFinance ? "advance" : null,
        blocker: advance.status === "held" ? "held" : "unavailable",
      };
    }
    if (record.stockReviewRequired)
      return { primary: "delivery", blocker: "review" };
    if (record.availability === "missing_stock")
      return {
        primary: canReserve ? "reservation" : null,
        blocker: "shortage",
      };
    if (record.availability === "unavailable" && record.reservationAvailable)
      return { primary: canReserve ? "reservation" : null, blocker: "stock" };
    return { primary: "delivery" };
  }
  if (!record.noChargeReplacement) {
    if (canRecord) return { primary: "service" };
    if (options.selectBillingSources) return { primary: "createInvoice" };
    if (canBillService) return { primary: "serviceInvoice" };
    if (singleDelivery) {
      if (billing === "open" || billing === "partial")
        return { primary: "createInvoice" };
      if (billing === "historical" || billing === "error")
        return {
          primary: "deliveryLink",
          blocker: billing === "historical" ? "history" : "billing",
        };
      if (!billing) return { primary: null };
    }
    if (options.reviewDocuments) return { primary: "documents" };
    if (singleInvoice) return { primary: "invoice" };
  }
  return { primary: singleDelivery ? "deliveryLink" : null };
}
