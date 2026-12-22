import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { shippingAddress } from "../../../../../packages/schemas/src/customer-shipping.ts";
import { sourcePrice } from "../../../../../packages/schemas/src/purchasing.ts";
import type { createPurchaseReceipt } from "../../../../../packages/schemas/src/purchasing-receipts.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  allocateSalesForPostedPurchaseReceipt,
  assertPurchaseReceiptAuthority,
  assertPurchasingPlanningReceiptPosition,
  listPurchaseStockPositions,
  postCommittedPurchaseReceipt,
  purchaseStockQuantity,
} from "../inventory/contract.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { ORDER_RECEIVE } from "./permissions.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function found<T>(value: T | null | undefined): T {
  if (value == null) throw new DomainError("NOT_FOUND", 404);
  return value;
}

type ReceiptHeader = {
  id: string;
  orderId: string;
  requestId: string;
  receivedAt: Date;
};
type ReceiptLine = {
  id: string;
  orderLineId: string;
  stockPositionId: string;
  quantity: Prisma.Decimal;
  stockQuantity: number;
};

function projectReceipt(row: ReceiptHeader, lines: ReceiptLine[]) {
  return {
    id: row.id,
    orderId: row.orderId,
    requestId: row.requestId,
    receivedAt: row.receivedAt.toISOString(),
    lines: lines.map(
      ({ id, orderLineId, stockPositionId, quantity, stockQuantity }) => ({
        id,
        movementId: id,
        orderLineId,
        stockPositionId,
        quantity: quantity.toFixed(6),
        stockQuantity,
      }),
    ),
  };
}

async function orderReceiptLines(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  receiptIds: string[],
) {
  return receiptIds.length
    ? tx.purchasingReceiptLine.findMany({
        where: { ...scopeWhere(scope), orderId, receiptId: { in: receiptIds } },
        orderBy: [{ orderLineId: "asc" }, { id: "asc" }],
      })
    : [];
}

export async function readPurchaseReceipt(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  requestId: string,
) {
  const receipt = found(
    await tx.purchasingReceipt.findFirst({
      where: { ...scopeWhere(scope), orderId, requestId },
    }),
  );
  return projectReceipt(
    receipt,
    await orderReceiptLines(tx, scope, orderId, [receipt.id]),
  );
}

export async function listPurchaseReceipts(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  page: number,
) {
  const where = { ...scopeWhere(scope), orderId };
  found(
    await tx.purchasingOrder.findFirst({
      where: { ...scopeWhere(scope), id: orderId },
      select: { id: true },
    }),
  );
  const pageSize = 10;
  const [receipts, total] = await Promise.all([
    tx.purchasingReceipt.findMany({
      where,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.purchasingReceipt.count({ where }),
  ]);
  const lines = await orderReceiptLines(
    tx,
    scope,
    orderId,
    receipts.map(({ id }) => id),
  );
  return {
    items: receipts.map((receipt) =>
      projectReceipt(
        receipt,
        lines.filter((line) => line.receiptId === receipt.id),
      ),
    ),
    page,
    pageSize,
    total,
  };
}

export async function purchaseReceiptPositionOptions(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  lineId: string,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RECEIVE);
  const line = found(
    await tx.purchasingOrderLine.findFirst({
      where: { ...scopeWhere(actor), orderId, id: lineId },
      select: { articleId: true },
    }),
  );
  const order = found(await tx.purchasingOrder.findFirst({
    where: { ...scopeWhere(actor), id: orderId },
    select: { planningWarehouseId: true },
  }));
  return {
    items: await listPurchaseStockPositions(tx, actor, line.articleId, order.planningWarehouseId ?? undefined),
  };
}

/** Called only inside the Purchasing project transaction, before Inventory posts the physical movement. */
export async function purchaseReceiptOrigin(
  tx: DbTx,
  scope: Scope,
  lineId: string,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RECEIVE);
  const where = scopeWhere(actor);
  const line = found(
    await tx.purchasingReceiptLine.findFirst({
      where: { ...where, id: lineId },
    }),
  );
  const receipt = found(
    await tx.purchasingReceipt.findFirst({
      where: {
        ...where,
        orderId: line.orderId,
        id: line.receiptId,
        receivedBy: actor.userId,
      },
      select: { id: true },
    }),
  );
  const order = found(
    await tx.purchasingOrder.findFirst({
      where: { ...where, id: line.orderId },
      select: { draftId: true, shipTo: true },
    }),
  );
  const orderLine = found(
    await tx.purchasingOrderLine.findFirst({
      where: { ...where, orderId: line.orderId, id: line.orderLineId },
      select: { draftLineId: true, articleId: true },
    }),
  );
  const draftLine = found(
    await tx.purchasingOrderDraftLine.findFirst({
      where: {
        ...where,
        id: orderLine.draftLineId,
        draftId: order.draftId,
        articleId: orderLine.articleId,
      },
      select: { priceSnapshot: true },
    }),
  );
  const price = sourcePrice.parse(draftLine.priceSnapshot);
  if (
    purchaseStockQuantity(line.quantity.toFixed(6), price) !==
    line.stockQuantity
  )
    throw new DomainError("PURCHASE_RECEIPT_ORIGIN_INVALID", 409);
  return {
    orderId: line.orderId,
    receiptId: receipt.id,
    articleId: orderLine.articleId,
    stockPositionId: line.stockPositionId,
    stockQuantity: line.stockQuantity,
    baseUnitCode: price.baseUnitCode,
    country: shippingAddress.parse(order.shipTo).country,
  };
}

export async function recordPurchaseReceipt(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: z.output<typeof createPurchaseReceipt>,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RECEIVE);
  await assertPurchaseReceiptAuthority(tx, actor);
  const where = scopeWhere(actor);
  const lines = input.lines.map((line) => ({
    ...line,
    quantity: new Prisma.Decimal(line.quantity).toFixed(6),
  }));
  const requestHash = hash({
    orderId,
    lines: [...lines].sort((a, b) =>
      a.orderLineId.localeCompare(b.orderLineId),
    ),
  });
  const prior = await tx.purchasingReceipt.findFirst({
    where: { ...where, requestId: input.requestId },
  });
  if (prior) {
    if (prior.orderId !== orderId || prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    const posted = await orderReceiptLines(tx, actor, orderId, [prior.id]);
    await allocateSalesForPostedPurchaseReceipt(tx, actor, posted.map(({ id }) => id), "replay");
    return projectReceipt(prior, posted);
  }
  const order = found(
    await tx.purchasingOrder.findFirst({
      where: { ...where, id: orderId },
      select: { draftId: true, planningWarehouseId: true },
    }),
  );
  if (
    await tx.purchasingOrderCancellation.findFirst({
      where: { ...where, orderId },
      select: { id: true },
    })
  )
    throw new DomainError("PURCHASE_ORDER_CANCELLED", 409);
  if (order.planningWarehouseId) {
    for (const { stockPositionId } of lines)
      await assertPurchasingPlanningReceiptPosition(tx, actor, order.planningWarehouseId, stockPositionId);
  }
  const orderLineIds = lines.map(({ orderLineId }) => orderLineId);
  const [orderLines, previous] = await Promise.all([
    tx.purchasingOrderLine.findMany({
      where: { ...where, orderId, id: { in: orderLineIds } },
    }),
    tx.purchasingReceiptLine.groupBy({
      by: ["orderLineId"],
      where: { ...where, orderId, orderLineId: { in: orderLineIds } },
      _sum: { stockQuantity: true },
    }),
  ]);
  const draftLines = await tx.purchasingOrderDraftLine.findMany({
    where: {
      ...where,
      draftId: order.draftId,
      id: { in: orderLines.map(({ draftLineId }) => draftLineId) },
    },
    select: { id: true, priceSnapshot: true },
  });
  const linesById = new Map(orderLines.map((line) => [line.id, line]));
  const priceByDraftLine = new Map(
    draftLines.map((line) => [line.id, line.priceSnapshot]),
  );
  const postedStock = new Map(
    previous.map((row) => [row.orderLineId, row._sum.stockQuantity ?? 0]),
  );
  const receiptId = randomUUID();
  const prepared = lines.map(({ orderLineId, stockPositionId, quantity }) => {
    const ordered = found(linesById.get(orderLineId));
    const price = sourcePrice.parse(
      found(priceByDraftLine.get(ordered.draftLineId)),
    );
    const stockQuantity = purchaseStockQuantity(quantity, price);
    if (
      stockQuantity >
      ordered.orderedBaseQuantity - (postedStock.get(orderLineId) ?? 0)
    )
      throw new DomainError("PURCHASE_OVER_RECEIPT", 409);
    return {
      ...where,
      id: randomUUID(),
      receiptId,
      orderId,
      orderLineId,
      stockPositionId,
      quantity: new Prisma.Decimal(quantity),
      stockQuantity,
    };
  });

  const receipt = await tx.purchasingReceipt.create({
    data: {
      ...where,
      id: receiptId,
      orderId,
      requestId: input.requestId,
      requestHash,
      receivedBy: actor.userId,
    },
  });
  await tx.purchasingReceiptLine.createMany({ data: prepared });
  // Post all physical positions before allocating competing standalone and set demand.
  for (const line of prepared)
    await postCommittedPurchaseReceipt(tx, actor, line.id, { deferSalesAllocation: true });
  await audit(tx, actor, "purchasing.receipt.posted", receiptId, {
    orderId,
    lines: prepared.length,
  });
  await allocateSalesForPostedPurchaseReceipt(tx, actor, prepared.map(({ id }) => id));
  return projectReceipt(
    receipt,
    [...prepared].sort((a, b) => a.orderLineId.localeCompare(b.orderLineId)),
  );
}
