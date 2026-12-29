import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ReservationPayment } from "../../../../../packages/schemas/src/sales-reservation-lifecycle.ts";

/** Internal guard. Sales supplies only Finance invoices resolved from a scoped native order's issued document chain. */
export async function reservationInvoicePayment(
  tx: DbTx,
  scope: Scope,
  invoiceIds: string[],
): Promise<ReservationPayment> {
  if (!invoiceIds.length) return "unpaid";
  const evidence = await tx.$queryRaw<{ id: string; status: string; paid: bigint }[]>`
    SELECT invoice.id, invoice.status, COALESCE(SUM(allocation."amountMicros")
      FILTER (WHERE payment.id IS NOT NULL AND journal.id IS NOT NULL), 0)::bigint AS paid
    FROM "FinanceInvoice" invoice
    LEFT JOIN "FinancePaymentAllocation" allocation
      ON (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
         (invoice."workspaceId", invoice."projectId", invoice.id)
    LEFT JOIN "FinancePayment" payment
      ON (payment."workspaceId", payment."projectId", payment.id) =
         (allocation."workspaceId", allocation."projectId", allocation."paymentId")
      AND payment."voidedAt" IS NULL AND payment.direction = 'incoming'
      AND payment.currency = invoice.currency
    LEFT JOIN "FinanceJournalEntry" journal
      ON (journal."workspaceId", journal."projectId", journal.id) =
         (payment."workspaceId", payment."projectId", payment."entryId")
    WHERE invoice."workspaceId" = ${scope.workspaceId}::uuid
      AND invoice."projectId" = ${scope.projectId}::uuid
      AND invoice.id = ANY(${invoiceIds}::uuid[])
      AND invoice.direction = 'receivable' AND invoice.kind = 'invoice'
    GROUP BY invoice.id, invoice.status
  `;
  // A settled delivery invoice does not prove that the entire remaining order is paid.
  if (evidence.some((row) => row.paid > 0n)) return "partial";
  if (evidence.length !== new Set(invoiceIds).size || evidence.some(({ status }) =>
    status !== "open" && status !== "voided")) return "unknown";
  return "unpaid";
}

/** A confirmed, unassigned receipt still makes expiry unsafe while Finance reconciles it. */
export async function hasUnassignedReservationAdvance(
  tx: DbTx, scope: Scope, requestIds: string[],
) {
  if (!requestIds.length) return false;
  const [result] = await tx.$queryRaw<{ pending: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "FinanceAdvanceReceipt" receipt
      LEFT JOIN LATERAL (
        SELECT action.kind FROM "FinanceAdvanceAction" action
        WHERE (action."workspaceId", action."projectId", action."receiptId") =
          (receipt."workspaceId", receipt."projectId", receipt.id)
        ORDER BY action.sequence DESC LIMIT 1
      ) current ON true
      WHERE receipt."workspaceId" = ${scope.workspaceId}::uuid AND receipt."projectId" = ${scope.projectId}::uuid
        AND receipt."originRequestId" = ANY(${requestIds}::uuid[])
        AND (current.kind IS NULL OR current.kind = 'deallocate')
    ) AS pending
  `;
  return result?.pending ?? true;
}
