import type { Locale } from "@/lib/i18n";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import type { SalesInvoiceDraftContext } from "../../../../../packages/schemas/src/sales-invoice-draft";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { hasSalesQuantity } from "./sales-position-values";

type BillingContext = Pick<
  SalesInvoiceDraftContext,
  "deliveryId" | "sourceStatus"
> & {
  lines: Pick<
    SalesInvoiceDraftContext["lines"][number],
    "available" | "invoiced"
  >[];
};

export function deliveryBillingState(
  record: Pick<SalesRecord, "id" | "noChargeReplacement">,
  write: boolean,
  context?: BillingContext | null,
) {
  if (record.noChargeReplacement) return "noCharge";
  if (!write) return "readOnly";
  if (!context || context.deliveryId !== record.id) return null;
  if (context.sourceStatus !== "ready") return "historical";
  if (!context.lines.length) return null;
  if (!context.lines.some(({ available }) => hasSalesQuantity(available)))
    return "invoiced";
  return context.lines.some(({ invoiced }) => hasSalesQuantity(invoiced ?? 0))
    ? "partial"
    : "open";
}

export function invoiceHeaderAmount(
  amount: string | undefined,
  currency: string | undefined,
  locale: Locale,
) {
  // Older invoice snapshots can omit the currency or exceed micros precision.
  if (!amount || !currency || !/^-?\d+(?:\.\d{1,6})?$/u.test(amount))
    return null;
  return formatExactMoney(parseAmount(amount, 6).toString(), currency, locale);
}

export function invoiceHeaderPlan(
  record: Pick<
    SalesRecord,
    | "invoiceSourceState"
    | "invoiceFinanceCategoryNeeds"
    | "financeHandoffAvailable"
    | "pdfAvailable"
    | "settlement"
  >,
  accountingStatus: SalesRecord["accountingStatus"],
  financeRead: boolean,
) {
  const settlement =
    financeRead &&
    accountingStatus === "posted" &&
    record.settlement &&
    "currency" in record.settlement
      ? record.settlement
      : null;
  const verified = record.invoiceSourceState === "verified";
  const categories =
    verified && accountingStatus === "pending" && record.financeHandoffAvailable
      ? record.invoiceFinanceCategoryNeeds
      : undefined;
  const paymentId =
    verified && settlement?.canRecordPayment
      ? settlement.financeInvoiceId
      : undefined;
  const primary = categories
    ? "handoff"
    : paymentId
      ? "payment"
      : record.pdfAvailable
        ? "pdf"
        : null;
  return { primary, categories, settlement, paymentId };
}
