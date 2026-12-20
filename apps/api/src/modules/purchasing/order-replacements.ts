import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ApprovePurchaseReplacement,
  PurchaseReplacement,
  PurchaseReplacementReceipt,
  RecordPurchaseReplacementReceipt,
} from "../../../../../packages/schemas/src/purchasing-replacements.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertNativePurchaseTrackingSupport,
  assertPurchaseReceiptAuthority,
  postCommittedReplacementReceipt,
  purchaseStockQuantity,
} from "../inventory/contract.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { ORDER_RECEIVE, ORDER_REPLACE } from "./permissions.ts";
import { supplierReturnSource } from "./supplier-returns.ts";

const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const pageSize = 10;

function found<T>(value: T | null | undefined): T {
  if (value == null) throw new DomainError("NOT_FOUND", 404);
  return value;
}

async function orderExists(tx: DbTx, scope: Scope, orderId: string) {
  found(
    await tx.purchasingOrder.findFirst({
      where: { ...scopedTo(scope), id: orderId },
      select: { id: true },
    }),
  );
}

type ReplacementRow = Omit<
  PurchaseReplacement,
  | "approvedAt"
  | "approvedQuantity"
  | "receivedQuantity"
  | "remainingQuantity"
  | "remainingBaseQuantity"
  | "status"
> & {
  approvedAt: Date;
  approvedQuantity: Prisma.Decimal;
  receivedQuantity: Prisma.Decimal;
};

function projectReplacement(row: ReplacementRow): PurchaseReplacement {
  const { approvedAt, approvedQuantity, receivedQuantity } = row;
  const remainingBaseQuantity =
    row.approvedBaseQuantity - row.receivedBaseQuantity;
  return {
    ...row,
    approvedAt: approvedAt.toISOString(),
    approvedQuantity: approvedQuantity.toFixed(6),
    receivedQuantity: receivedQuantity.toFixed(6),
    remainingQuantity: approvedQuantity.sub(receivedQuantity).toFixed(6),
    remainingBaseQuantity,
    status:
      remainingBaseQuantity === 0
        ? "completed"
        : row.receivedBaseQuantity > 0
          ? "partial"
          : "open",
  };
}

function replacementRows(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  filters: Prisma.Sql,
  paging = Prisma.empty,
) {
  return tx.$queryRaw<ReplacementRow[]>`
    SELECT replacement.id, replacement."orderId", replacement."requestId",
      replacement."returnLineId", replacement."supplierReference", replacement."approvedAt",
      replacement.quantity AS "approvedQuantity", replacement."stockQuantity" AS "approvedBaseQuantity",
      original."orderLineId", line."articleId", draft."priceSnapshot"->>'unitCode' AS "unitCode",
      received.quantity AS "receivedQuantity", received.stock AS "receivedBaseQuantity"
    FROM "PurchasingReplacement" replacement
    JOIN "PurchasingSupplierReturnLine" returned
      ON (returned."workspaceId", returned."projectId", returned."orderId", returned.id) =
        (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement."returnLineId")
    JOIN "PurchasingReceiptLine" original
      ON (original."workspaceId", original."projectId", original."orderId", original.id) =
        (returned."workspaceId", returned."projectId", returned."orderId", returned."sourceReceiptLineId")
    JOIN "PurchasingOrderLine" line
      ON (line."workspaceId", line."projectId", line."orderId", line.id) =
        (original."workspaceId", original."projectId", original."orderId", original."orderLineId")
    JOIN "PurchasingOrderDraftLine" draft
      ON (draft."workspaceId", draft."projectId", draft.id, draft."articleId") =
        (line."workspaceId", line."projectId", line."draftLineId", line."articleId")
    CROSS JOIN LATERAL (
      SELECT COALESCE(sum(posting.quantity), 0) AS quantity,
        COALESCE(sum(posting."stockQuantity"), 0)::int AS stock
      FROM "PurchasingReplacementReceipt" posting
      WHERE (posting."workspaceId", posting."projectId", posting."orderId", posting."replacementId") =
        (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement.id)
    ) received
    WHERE replacement."workspaceId" = ${scope.workspaceId}::uuid
      AND replacement."projectId" = ${scope.projectId}::uuid
      AND replacement."orderId" = ${orderId}::uuid
      ${filters}
    ORDER BY replacement."approvedAt" DESC, replacement.id DESC
    ${paging}
  `;
}

export async function listPurchaseReplacements(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  page: number,
  returnLineId?: string,
) {
  await orderExists(tx, scope, orderId);
  const [rows, total] = await Promise.all([
    replacementRows(
      tx,
      scope,
      orderId,
      returnLineId
        ? Prisma.sql`AND replacement."returnLineId" = ${returnLineId}::uuid`
        : Prisma.empty,
      Prisma.sql`LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    ),
    tx.purchasingReplacement.count({
      where: { ...scopedTo(scope), orderId, returnLineId },
    }),
  ]);
  return { items: rows.map(projectReplacement), page, pageSize, total };
}

export async function readPurchaseReplacement(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  id: string,
) {
  const [row] = await replacementRows(
    tx,
    scope,
    orderId,
    Prisma.sql`AND replacement.id = ${id}::uuid`,
  );
  return projectReplacement(found(row));
}

export async function readPurchaseReplacementByRequest(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  requestId: string,
) {
  const [row] = await replacementRows(
    tx,
    scope,
    orderId,
    Prisma.sql`AND replacement."requestId" = ${requestId}::uuid`,
  );
  return projectReplacement(found(row));
}

async function returnLineById(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  id: string,
) {
  return found(
    await tx.purchasingSupplierReturnLine.findFirst({
      where: { ...scopedTo(scope), orderId, id },
      select: {
        sourceReceiptLineId: true,
        quantity: true,
        stockQuantity: true,
      },
    }),
  );
}

async function replacementAvailability(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  returnLineId: string,
) {
  const [returned, approved] = await Promise.all([
    returnLineById(tx, scope, orderId, returnLineId),
    tx.purchasingReplacement.aggregate({
      where: { ...scopedTo(scope), orderId, returnLineId },
      _sum: { quantity: true, stockQuantity: true },
    }),
  ]);
  return {
    ...returned,
    availableQuantity: returned.quantity.sub(approved._sum.quantity ?? 0),
    availableStock: returned.stockQuantity - (approved._sum.stockQuantity ?? 0),
  };
}

export async function purchaseReplacementAvailability(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  returnLineId: string,
) {
  const available = await replacementAvailability(
    tx,
    scope,
    orderId,
    returnLineId,
  );
  return {
    quantity: available.availableQuantity.toFixed(6),
    stockQuantity: available.availableStock,
  };
}

export async function authorizePurchaseReplacement(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: ApprovePurchaseReplacement,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_REPLACE);
  const where = scopedTo(actor);
  const { requestId, returnLineId, supplierReference = null } = input;
  const quantity = new Prisma.Decimal(input.quantity);
  const requestHash = hash({
    orderId,
    returnLineId,
    supplierReference,
    quantity: quantity.toFixed(6),
  });
  const previous = await tx.purchasingReplacement.findFirst({
    where: { ...where, requestId },
    select: { id: true, orderId: true, requestHash: true },
  });
  if (previous) {
    if (previous.orderId !== orderId || previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return readPurchaseReplacement(tx, actor, orderId, previous.id);
  }

  const available = await replacementAvailability(
    tx,
    actor,
    orderId,
    returnLineId,
  );
  const { orderLine, price } = await supplierReturnSource(
    tx,
    actor,
    orderId,
    available.sourceReceiptLineId,
  );
  const stockQuantity = purchaseStockQuantity(quantity.toFixed(6), price);
  if (
    stockQuantity > available.availableStock ||
    quantity.gt(available.availableQuantity)
  )
    throw new DomainError("PURCHASE_REPLACEMENT_LIMIT", 409);

  await assertNativePurchaseTrackingSupport(tx, actor, orderLine.articleId);
  const id = randomUUID();
  await tx.purchasingReplacement.create({
    data: {
      ...where,
      id,
      orderId,
      returnLineId,
      requestId,
      requestHash,
      quantity,
      stockQuantity,
      supplierReference,
      approvedBy: actor.userId,
    },
  });
  await audit(tx, actor, "purchasing.replacement.approved", id, {
    orderId,
    returnLineId,
  });
  return readPurchaseReplacement(tx, actor, orderId, id);
}

type ReplacementReceiptRow = Omit<
  PurchaseReplacementReceipt,
  "movementId" | "quantity" | "receivedAt"
> & {
  quantity: Prisma.Decimal;
  receivedAt: Date;
};

function projectReceipt({
  id,
  orderId,
  replacementId,
  requestId,
  stockPositionId,
  quantity,
  stockQuantity,
  receivedAt,
}: ReplacementReceiptRow): PurchaseReplacementReceipt {
  return {
    id,
    movementId: id,
    orderId,
    replacementId,
    requestId,
    stockPositionId,
    stockQuantity,
    quantity: quantity.toFixed(6),
    receivedAt: receivedAt.toISOString(),
  };
}

async function replacementById(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  id: string,
) {
  return found(
    await tx.purchasingReplacement.findFirst({
      where: { ...scopedTo(scope), orderId, id },
      select: { returnLineId: true, quantity: true, stockQuantity: true },
    }),
  );
}

export async function listPurchaseReplacementReceipts(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  replacementId: string,
  page: number,
) {
  await replacementById(tx, scope, orderId, replacementId);
  const where = { ...scopedTo(scope), orderId, replacementId };
  const [rows, total] = await Promise.all([
    tx.purchasingReplacementReceipt.findMany({
      where,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.purchasingReplacementReceipt.count({ where }),
  ]);
  return { items: rows.map(projectReceipt), page, pageSize, total };
}

export async function readPurchaseReplacementReceipt(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  replacementId: string,
  requestId: string,
) {
  return projectReceipt(
    found(
      await tx.purchasingReplacementReceipt.findFirst({
        where: { ...scopedTo(scope), orderId, replacementId, requestId },
      }),
    ),
  );
}

export async function receivePurchaseReplacement(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  replacementId: string,
  input: RecordPurchaseReplacementReceipt,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RECEIVE);
  await assertPurchaseReceiptAuthority(tx, actor);
  const where = scopedTo(actor);
  const { requestId, stockPositionId } = input;
  const quantity = new Prisma.Decimal(input.quantity);
  const requestHash = hash({
    orderId,
    replacementId,
    stockPositionId,
    quantity: quantity.toFixed(6),
  });
  const previous = await tx.purchasingReplacementReceipt.findFirst({
    where: { ...where, requestId },
  });
  if (previous) {
    if (
      previous.orderId !== orderId ||
      previous.replacementId !== replacementId ||
      previous.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    return projectReceipt(previous);
  }
  const [approved, received] = await Promise.all([
    replacementById(tx, actor, orderId, replacementId),
    tx.purchasingReplacementReceipt.aggregate({
      where: { ...where, orderId, replacementId },
      _sum: { quantity: true, stockQuantity: true },
    }),
  ]);
  const returned = await returnLineById(
    tx,
    actor,
    orderId,
    approved.returnLineId,
  );
  const { price } = await supplierReturnSource(
    tx,
    actor,
    orderId,
    returned.sourceReceiptLineId,
  );
  const stockQuantity = purchaseStockQuantity(quantity.toFixed(6), price);
  if (
    stockQuantity >
      approved.stockQuantity - (received._sum.stockQuantity ?? 0) ||
    quantity.gt(approved.quantity.sub(received._sum.quantity ?? 0))
  )
    throw new DomainError("PURCHASE_REPLACEMENT_OVER_RECEIPT", 409);
  const row = await tx.purchasingReplacementReceipt.create({
    data: {
      ...where,
      id: randomUUID(),
      orderId,
      replacementId,
      requestId,
      requestHash,
      stockPositionId,
      quantity,
      stockQuantity,
      receivedBy: actor.userId,
    },
  });
  await postCommittedReplacementReceipt(tx, actor, row.id);
  await audit(tx, actor, "purchasing.replacement.received", row.id, {
    orderId,
    replacementId,
  });
  return projectReceipt(row);
}

/** Resolve the immutable receipt and original article facts for the Inventory-owned stock effect. */
export async function purchaseReplacementReceiptOrigin(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RECEIVE);
  const receipt = found(
    await tx.purchasingReplacementReceipt.findFirst({
      where: { ...scopedTo(actor), id, receivedBy: actor.userId },
    }),
  );
  const approved = await replacementById(
    tx,
    actor,
    receipt.orderId,
    receipt.replacementId,
  );
  const returned = await returnLineById(
    tx,
    actor,
    receipt.orderId,
    approved.returnLineId,
  );
  const { orderLine, price, country } = await supplierReturnSource(
    tx,
    actor,
    receipt.orderId,
    returned.sourceReceiptLineId,
  );
  if (
    purchaseStockQuantity(receipt.quantity.toFixed(6), price) !==
      receipt.stockQuantity ||
    purchaseStockQuantity(approved.quantity.toFixed(6), price) !==
      approved.stockQuantity ||
    receipt.stockQuantity > approved.stockQuantity ||
    approved.stockQuantity > returned.stockQuantity
  )
    throw new DomainError("PURCHASE_REPLACEMENT_ORIGIN_INVALID", 409);
  return {
    orderId: receipt.orderId,
    receiptId: receipt.id,
    articleId: orderLine.articleId,
    stockPositionId: receipt.stockPositionId,
    stockQuantity: receipt.stockQuantity,
    baseUnitCode: price.baseUnitCode,
    country,
  };
}
