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
export {
  assertDirectOrderPartnerMayCommit,
  claimDirectOrder,
  completeDirectOrder,
  releaseDirectOrder,
} from "./direct-fulfillment.ts";
export { READ as SALES_READ, WRITE as SALES_WRITE } from "./permissions.ts";

import { z } from "zod";
import { setSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";
import {
  fulfilmentPositions,
  shipmentLineQuantity,
  storedSetSnapshot,
} from "./set-fulfilment.ts";
import { salesLineQuantity } from "../../../../../packages/schemas/src/sales-line.ts";
import { wholeSalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { regulatoryItems } from "./operations-context.ts";
export { fulfilmentPositions, shipmentLineQuantity } from "./set-fulfilment.ts";

/** Logistics has already stored physical quantity for stock and whole sets for bundles. */
export function shipmentStockMovements(
  line: Parameters<typeof fulfilmentPositions>[0],
  quantity: number,
) {
  return fulfilmentPositions({ ...line, unitSnapshot: null }, quantity);
}
export { regulatoryItems, saleDestination } from "./operations-context.ts";
async function readReference(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "sales"), READ);
}
const recordedPositions = z.array(
  z.object({ lineId: z.uuid(), quantity: salesLineQuantity }),
);

function bundlePick(
  row: Parameters<typeof storedSetSnapshot>[0],
  quantity: number,
) {
  const snapshot = storedSetSnapshot(row);
  return snapshot
    ? {
        lineId: row.id,
        quantity,
        version: snapshot.version,
        location: snapshot.location,
        components: snapshot.components.map(
          ({ sku, name, baseUnitCode, quantityPerSet }) => ({
            sku,
            name,
            baseUnitCode,
            quantity: quantityPerSet * quantity,
          }),
        ),
      }
    : null;
}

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
          OR: [{ itemId: { not: null } }, { setVersionId: { not: null } }],
        },
        select: {
          id: true,
          orderId: true,
          itemId: true,
          setSnapshot: true,
          unitSnapshot: true,
        },
      })
    : [];
  const physicalByLine = new Map(rows.map((row) => [row.id, row]));
  return positions.map((lines, index) => {
    const shippable = [];
    const setPicking = [];
    for (const { lineId, quantity } of lines) {
      const row = physicalByLine.get(lineId.toLowerCase());
      if (!row || row.orderId !== deliveries[index]!.orderId) continue;
      const physical = shipmentLineQuantity(row, quantity);
      shippable.push({ lineId: row.id, quantity: physical });
      const pick = bundlePick(row, physical);
      if (pick) setPicking.push(pick);
    }
    return { shippable, setPicking };
  });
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
    order?.offerId &&
    (await tx.financeSaleOffer.findFirst({
      where: { projectId: s.projectId, id: order.offerId },
    }));
  if (!delivery || !order || !offer) throw new DomainError("NOT_FOUND", 404);
  if (delivery.directFulfillment)
    throw new DomainError("DELIVERY_DIRECT_FULFILLMENT", 409);
  const [physical] = await physicalPositions(tx, s, [delivery]);
  return { delivery, order, offer, ...physical! };
}
/** An authorized Logistics action needs item identity, not access to Sales records. */
export async function shipmentRegulatoryItems(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  positions: Array<{ lineId: string; quantity: number }>,
) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...tenant, id: deliveryId },
    select: { orderId: true, lines: true, destination: true },
  });
  if (!delivery) throw new DomainError("NOT_FOUND", 404);
  const known = new Map(
    recordedPositions
      .parse(delivery.lines)
      .map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const lines = await tx.financeSaleLine.findMany({
    where: {
      ...tenant,
      orderId: delivery.orderId,
      id: { in: positions.map((row) => row.lineId) },
    },
    select: {
      id: true,
      articleId: true,
      itemId: true,
      setSnapshot: true,
      setVersionId: true,
      unitSnapshot: true,
    },
  });
  const selected = positions.map(({ lineId, quantity }) => {
    const line = lines.find(({ id }) => id === lineId);
    const delivered = known.get(lineId);
    if (
      !line ||
      delivered === undefined ||
      (!line.itemId && !line.setSnapshot) ||
      quantity > shipmentLineQuantity(line, delivered)
    )
      throw new DomainError("SHIPMENT_LINE_NOT_PHYSICAL", 409);
    return { line, quantity };
  });
  return {
    items: await regulatoryItems(tx, s, selected, "base"),
    destination: delivery.destination,
  };
}

export async function saleLineReference(tx: DbTx, s: Scope, id: string) {
  await readReference(tx, s);
  const line = await tx.financeSaleLine.findFirst({
    where: { projectId: s.projectId, id },
  });
  if (!line) throw new DomainError("NOT_FOUND", 404);
  return line;
}
export async function orderProductReference(tx: DbTx, s: Scope, id: string) {
  const line = await saleLineReference(tx, s, id);
  const articleId =
    line.articleId ??
    (line.itemId
      ? ((
          await tx.financeStockItem.findFirst({
            where: {
              workspaceId: s.workspaceId,
              projectId: s.projectId,
              id: line.itemId,
            },
            select: { articleId: true },
          })
        )?.articleId ?? null)
      : null);
  const snapshot = setSnapshot.safeParse(line.setSnapshot);
  const set =
    snapshot.success &&
    snapshot.data.articleId === articleId &&
    snapshot.data.versionId === line.setVersionId
      ? {
          versionId: snapshot.data.versionId,
          version: snapshot.data.version,
          componentIds: snapshot.data.components.map(
            ({ articleId: componentId }) => componentId,
          ),
        }
      : null;
  return { articleId, set };
}
export async function listFulfilments(tx: DbTx, s: Scope) {
  await readReference(tx, s);
  const deliveries = await tx.financeDelivery.findMany({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      directFulfillment: false,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const shippable = await physicalPositions(tx, s, deliveries);
  return deliveries.flatMap((delivery, index) => {
    const { shippable: lines, setPicking } = shippable[index]!;
    return lines.length
      ? [{ ...delivery, lines, ...(setPicking.length ? { setPicking } : {}) }]
      : [];
  });
}
export async function listReservedBundlePicks(tx: DbTx, s: Scope) {
  await readReference(tx, s);
  const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
  const lines = await tx.financeSaleLine.findMany({
    where: { ...scope, setVersionId: { not: null }, reserved: { gt: 0 } },
    select: {
      id: true,
      orderId: true,
      description: true,
      articleName: true,
      itemId: true,
      setSnapshot: true,
      reserved: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 200,
  });
  const orders = await tx.financeSaleOrder.findMany({
    where: { ...scope, id: { in: lines.map((row) => row.orderId) } },
    select: { id: true, externalKey: true },
  });
  const orderKeys = new Map(
    orders.map((order) => [order.id, order.externalKey]),
  );
  return lines.flatMap((line) => {
    const reserved = wholeSalesQuantity(line.reserved);
    const pick = reserved === null ? null : bundlePick(line, reserved);
    const orderKey = orderKeys.get(line.orderId);
    return pick && orderKey
      ? [{ ...pick, orderKey, name: line.articleName ?? line.description }]
      : [];
  });
}
export { handoffIssuedInvoice } from "./service.ts";
