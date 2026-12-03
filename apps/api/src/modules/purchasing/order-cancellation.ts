import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CancelPurchaseOrder } from "../../../../../packages/schemas/src/purchasing-orders.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { purchaseOrderDetail, requirePurchaseOrderActor } from "./orders.ts";
import { ORDER_CANCEL } from "./permissions.ts";

export async function cancelPurchaseOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: CancelPurchaseOrder,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_CANCEL);
  const where = { workspaceId: actor.workspaceId, projectId: actor.projectId };
  const { requestId, reason } = input;
  const requestHash = hash({ orderId, reason });
  const previous = await tx.purchasingOrderCancellation.findFirst({
    where: { ...where, requestId },
    select: { orderId: true, requestHash: true },
  });
  if (previous) {
    if (previous.orderId !== orderId || previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return purchaseOrderDetail(tx, actor, previous.orderId);
  }
  const order = await purchaseOrderDetail(tx, actor, orderId);
  const open = order.lines.filter((line) => line.remainingBaseQuantity > 0);
  if (!open.length) throw new DomainError("PURCHASE_ORDER_NOT_OPEN", 409);
  const id = randomUUID();
  await tx.purchasingOrderCancellation.create({
    data: {
      ...where,
      id,
      orderId,
      requestId,
      requestHash,
      reason,
      cancelledBy: actor.userId,
    },
  });
  await tx.purchasingOrderCancellationLine.createMany({
    data: open.map((line) => ({
      ...where,
      orderId,
      cancellationId: id,
      orderLineId: line.id,
      quantity: new Prisma.Decimal(line.remainingQuantity),
      stockQuantity: line.remainingBaseQuantity,
    })),
  });
  await audit(tx, actor, "purchasing.order.cancelled", id, {
    orderId,
    lines: open.length,
  });
  return purchaseOrderDetail(tx, actor, orderId);
}
