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

import { z } from "zod";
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
const recordedPositions = z.array(
  z.object({ lineId: z.uuid(), quantity: z.int().positive() }),
);

async function physicalPositions(
  tx: DbTx,
  s: Scope,
  deliveries: { orderId: string; lines: unknown }[],
) {
  const positions = deliveries.map((delivery) =>
    recordedPositions.parse(delivery.lines),
  );
  const lineIds = [...new Set(positions.flat().map(({ lineId }) => lineId))];
  const rows = lineIds.length
    ? await tx.financeSaleLine.findMany({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          id: { in: lineIds },
          itemId: { not: null },
        },
        select: { id: true, orderId: true },
      })
    : [];
  const physicalOrderByLine = new Map(
    rows.map(({ id, orderId }) => [id, orderId]),
  );
  return positions.map((lines, index) =>
    lines.filter(
      ({ lineId }) =>
        physicalOrderByLine.get(lineId.toLowerCase()) ===
        deliveries[index]!.orderId,
    ),
  );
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
  const [shippable] = await physicalPositions(tx, s, [delivery]);
  return { delivery, order, offer, shippable: shippable! };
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
  const deliveries = await tx.financeDelivery.findMany({
    where: { workspaceId: s.workspaceId, projectId: s.projectId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const shippable = await physicalPositions(tx, s, deliveries);
  return deliveries.flatMap((delivery, index) => {
    const lines = shippable[index]!;
    return lines.length ? [{ ...delivery, lines }] : [];
  });
}
export { handoffIssuedInvoice } from "./service.ts";
