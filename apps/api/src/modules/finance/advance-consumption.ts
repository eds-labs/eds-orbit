import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

export type AdvanceAmounts = {
  netMicros: bigint;
  taxMicros: bigint;
  grossMicros: bigint;
};

export const noAdvance: Readonly<AdvanceAmounts> = {
  netMicros: 0n,
  taxMicros: 0n,
  grossMicros: 0n,
};

export async function advancesConsumedByReceipt(
  tx: DbTx,
  scope: Scope,
  receiptIds: readonly string[],
): Promise<Map<string, AdvanceAmounts>> {
  if (!receiptIds.length) return new Map();
  const sums = await tx.financeAdvanceApplication.groupBy({
    by: ["receiptId"],
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      receiptId: { in: [...receiptIds] },
    },
    _sum: { grossMicros: true, netMicros: true, taxMicros: true },
  });
  return new Map(
    sums.map(({ receiptId, _sum }) => [
      receiptId,
      {
        grossMicros: _sum.grossMicros ?? 0n,
        netMicros: _sum.netMicros ?? 0n,
        taxMicros: _sum.taxMicros ?? 0n,
      },
    ]),
  );
}

export async function assertAdvanceReceiptUnapplied(
  tx: DbTx,
  scope: Scope,
  receiptId: string,
) {
  const applied = await tx.financeAdvanceApplication.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      receiptId,
    },
    select: { id: true },
  });
  if (applied)
    throw new DomainError("FINANCE_ADVANCE_RECEIPT_CORRECTION_REQUIRED", 409);
}

export const F06_FINAL_INVOICE_SOURCE = "f06_final_invoice";
export const F06_APPLIED_ADVANCE_SOURCE = "f06_invoice_advance";

export async function isF06FinalInvoice(
  tx: DbTx,
  scope: Scope,
  entryId: string | null,
) {
  return (
    entryId !== null &&
    Boolean(
      await tx.financeJournalEntry.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          id: entryId,
          sourceType: F06_FINAL_INVOICE_SOURCE,
        },
        select: { id: true },
      }),
    )
  );
}
