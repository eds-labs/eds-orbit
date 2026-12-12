import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { readDeliveryPositionBindings } from "../sales/contract.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RecallTrace } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import {
  type RecallImpactItem,
  recordedPositions,
  matchRecordedLine,
} from "../../../../../packages/schemas/src/inventory-recall-trace.ts";
import { setSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";

import { wholeSalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { shipmentLineQuantity } from "../sales/contract.ts";

const CAP = 300;
async function authorized(tx: DbTx, scope: Scope) {
  try {
    await requireModule(tx, scope);
    const actor = await actorScope(
      scope.workspaceId,
      scope.projectId,
      scope.userId,
    );
    if (!actor) return false;
    authorize(moduleScope(actor, "logistics"), READ);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

export async function productRecallTrace(
  tx: DbTx,
  scope: Scope,
  articleIds: string[],
): Promise<RecallTrace> {
  if (!(await authorized(tx, scope)))
    return {
      status: "unavailable",
      items: [],
      unresolved: 0,
      truncated: false,
    };
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const [shipments, reserved] = await Promise.all([
    tx.financeShipment.findMany({
      where: tenant,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: CAP + 1,
      select: {
        id: true,
        deliveryId: true,
        externalKey: true,
        status: true,
        bookingState: true,
        lines: true,
        originShipmentId: true,
      },
    }),
    tx.financeSaleLine.findMany({
      where: {
        ...tenant,
        reserved: { gt: 0 },
        OR: [{ itemId: { not: null } }, { setVersionId: { not: null } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: CAP + 1,
    }),
  ]);
  let unresolved = 0;
  const shipmentsWithLines = shipments.slice(0, CAP).flatMap((record) => {
    const positions = recordedPositions.safeParse(record.lines);
    if (!positions.success) {
      unresolved++;
      return [];
    }
    return [{ record, positions: positions.data }];
  });
  const deliveryIds = shipmentsWithLines.map(({ record }) => record.deliveryId);
  const lineIds = [
    ...new Set(
      shipmentsWithLines.flatMap(({ positions }) =>
        positions.map(({ lineId }) => lineId),
      ),
    ),
  ];
  const orderIds = [
    ...new Set(reserved.slice(0, CAP).map(({ orderId }) => orderId)),
  ];
  const [delivered, assigned, returns, orders] = await Promise.all([
    tx.financeDelivery.findMany({
      where: { ...tenant, id: { in: deliveryIds } },
      select: { id: true, orderId: true, lines: true },
    }),
    tx.financeSaleLine.findMany({ where: { ...tenant, id: { in: lineIds } } }),
    tx.financeReturnCase.findMany({
      where: {
        ...tenant,
        shipmentId: { in: shipments.slice(0, CAP).map(({ id }) => id) },
      },
      select: { id: true, externalKey: true, shipmentId: true, state: true },
    }),
    tx.financeSaleOrder.findMany({
      where: { ...tenant, id: { in: orderIds } },
      select: { id: true, externalKey: true },
    }),
  ]);
  const stockIds = [
    ...new Set(
      [...assigned, ...reserved].flatMap(({ itemId }) =>
        itemId ? [itemId] : [],
      ),
    ),
  ];
  const stock = await tx.financeStockItem.findMany({
    where: { ...tenant, id: { in: stockIds } },
    select: { id: true, articleId: true },
  });
  const stockMap = new Map(stock.map(({ id, articleId }) => [id, articleId]));
  const deliveryPositions = await readDeliveryPositionBindings(
    tx,
    scope,
    delivered,
  );
  const lineMap = new Map(assigned.map((line) => [line.id, line]));
  const returnMap = new Map(returns.map((row) => [row.shipmentId, row]));
  const orderKeys = new Map(
    orders.map((order) => [order.id, order.externalKey]),
  );
  const selected = new Set(articleIds);
  const items: RecallImpactItem[] = [];
  function matches(line: (typeof assigned)[number], quantity: number) {
    const articleId =
      line.articleId ??
      (line.itemId ? (stockMap.get(line.itemId) ?? null) : null);
    if (
      !articleId ||
      (line.setVersionId && !setSnapshot.safeParse(line.setSnapshot).success)
    )
      unresolved++;
    return matchRecordedLine(
      selected,
      articleId,
      line.id,
      quantity,
      line.setSnapshot,
      line.position + 1,
    );
  }
  for (const { record, positions } of shipmentsWithLines) {
    const boundLines = deliveryPositions.get(record.deliveryId);
    const affected = positions.flatMap(({ lineId, quantity }) => {
      const line = lineMap.get(lineId);
      if (line && line.orderId === boundLines?.get(lineId)?.orderId)
        return matches(line, quantity);
      unresolved++;
      return [];
    });
    if (!affected.length) continue;
    items.push({
      kind: "shipment",
      id: record.id,
      reference: record.externalKey,
      state: record.status === "pending" ? record.bookingState : record.status,
      relatedId: record.originShipmentId ?? record.deliveryId,
      affected,
    });
    const reverse = returnMap.get(record.id);
    if (reverse)
      items.push({
        kind: "return",
        id: reverse.id,
        reference: reverse.externalKey,
        state: reverse.state,
        relatedId: record.id,
        affected,
      });
  }
  for (const line of reserved.slice(0, CAP)) {
    const quantity = line.itemId
      ? shipmentLineQuantity(line, line.reserved)
      : wholeSalesQuantity(line.reserved);
    if (quantity === null) {
      unresolved++;
      continue;
    }
    const affected = matches(line, quantity);
    const reference = orderKeys.get(line.orderId);
    if (affected.length && reference)
      items.push({
        kind: "pick",
        id: line.id,
        reference,
        state: "pending_pick",
        relatedId: line.orderId,
        affected,
      });
  }
  return {
    status: "available",
    items,
    unresolved,
    truncated: shipments.length > CAP || reserved.length > CAP,
  };
}
