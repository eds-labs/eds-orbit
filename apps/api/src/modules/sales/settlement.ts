import type { SalesInvoiceSettlement } from "../../../../../packages/schemas/src/sales-settlement.ts";

export function salesInvoiceSettlement(
  settlements: ReadonlyMap<string, SalesInvoiceSettlement>,
  financeId: string | null,
  documentTotal: unknown,
): SalesInvoiceSettlement {
  if (financeId)
    return (
      settlements.get(financeId) ?? {
        status: "unavailable",
        canRecordPayment: false,
      }
    );
  const noReceivable =
    typeof documentTotal === "string" && /^-?0+(?:\.0+)?$/u.test(documentTotal);
  return {
    status: noReceivable ? "not_required" : "not_posted",
    canRecordPayment: false,
  };
}
