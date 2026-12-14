import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireFinance } from "./gate.ts";

/** Verifies the Finance-owned allocation linked to the Sales issued invoice. */
export async function representativePaymentSource(
  tx: DbTx,
  scope: Scope,
  allocationId: string,
  invoiceId: string,
) {
  await requireFinance(tx, scope);
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const missing = () =>
    new DomainError("REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND", 404);
  const allocation = await tx.financePaymentAllocation.findFirst({
    where: { ...tenant, id: allocationId, invoiceId, amountMicros: { gt: 0n } },
    select: { paymentId: true },
  });
  if (!allocation) throw missing();
  const payment = await tx.financePayment.findFirst({
    where: {
      ...tenant,
      id: allocation.paymentId,
      direction: "incoming",
      voidedAt: null,
    },
    select: { id: true },
  });
  if (!payment) throw missing();
}
