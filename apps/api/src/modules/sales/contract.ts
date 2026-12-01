/** Public sales contracts. Commercial reads are project scoped; portal adapters additionally require exact object grants. */
export {
  releaseIssuer,
  createOffer,
  acceptOffer,
  createOrder,
  orderView,
  reserve,
  deliver,
  cancelRemainder,
  issueDelivery,
  issuedView,
  salesOverview,
  offerSnapshot,
  ids,
  json,
  day,
  currency,
} from "./service.ts";

import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";
async function readReference(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "sales"), READ);
}
export async function fulfilmentReference(tx: DbTx, s: Scope, id: string) {
  await readReference(tx, s);
  const delivery = await tx.financeDelivery.findFirst({
    where: { projectId: s.projectId, id },
  });
  const order =
    delivery &&
    (await tx.financeSaleOrder.findFirst({
      where: { projectId: s.projectId, id: delivery.orderId },
    }));
  const offer =
    order &&
    (await tx.financeSaleOffer.findFirst({
      where: { projectId: s.projectId, id: order.offerId },
    }));
  if (!delivery || !order || !offer) throw new DomainError("NOT_FOUND", 404);
  return { delivery, order, offer };
}
export async function saleLineReference(tx: DbTx, s: Scope, id: string) {
  await readReference(tx, s);
  const line = await tx.financeSaleLine.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!line) throw new DomainError("NOT_FOUND", 404);
  return line;
}
export async function listFulfilments(tx: DbTx, s: Scope) {
  await readReference(tx, s);
  return tx.financeDelivery.findMany({
    where: { projectId: s.projectId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}
export { handoffIssuedInvoice } from "./service.ts";
