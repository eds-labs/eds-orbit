import { z } from "zod";
import { MAX_STOCK_QUANTITY } from "./stock-balances.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError, hash } from "../../shared.ts";
import { articleOperations, canTrackStock } from "./article-policy.ts";
import {
  appendPhysicalStockMovement,
  nativeStockMovementOmit,
  customerReturnInspectionKeyPrefix,
  customerReturnInspectionKinds,
  requireInventoryAccess,
} from "./service.ts";

const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const originIdentity = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => !value.includes("\0"));
const input = z.strictObject({
  originId: originIdentity,
  itemId: z.uuid().toLowerCase(),
  quantity: z.int().positive().max(MAX_STOCK_QUANTITY),
});
const dispositionInput = input.extend({
  receiptOriginId: originIdentity,
  disposition: z.enum(["restock", "dispose"]),
});

export function assertCustomerReturnStockAuthority(tx: DbTx, scope: Scope) {
  return requireInventoryAccess(tx, scope, true);
}

export async function canBookCustomerReturnStock(tx: DbTx, scope: Scope) {
  try {
    await assertCustomerReturnStockAuthority(tx, scope);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

function receiptKey(originId: string) {
  return customerReturnInspectionKeyPrefix + "receipt:" + hash(originId);
}

async function movementFor(tx: DbTx, scope: Scope, externalKey: string) {
  return tx.financeStockMovement.findFirst({
    where: { ...scopedTo(scope), externalKey },
    omit: nativeStockMovementOmit,
  });
}

function requireExactReplay(
  previous: NonNullable<Awaited<ReturnType<typeof movementFor>>>,
  operation: {
    requestHash: string;
    itemId: string;
    kind: string;
    delta: number;
    inspectionDelta: number;
    reason: string;
  },
) {
  if (
    previous.requestHash !== operation.requestHash ||
    previous.itemId !== operation.itemId ||
    previous.kind !== operation.kind ||
    previous.delta !== operation.delta ||
    previous.inspectionDelta !== operation.inspectionDelta ||
    previous.reason !== operation.reason ||
    previous.reservedDelta !== 0
  )
    throw new DomainError("RETRY_CONFLICT", 409);
  return previous;
}

async function stockPosition(tx: DbTx, scope: Scope, itemId: string) {
  const tenant = scopedTo(scope);
  const position = await tx.financeStockItem.findFirst({
    where: { ...tenant, id: itemId },
    select: {
      id: true,
      articleId: true,
      onHand: true,
      reserved: true,
      blocked: true,
      inspectionOnHand: true,
    },
  });
  if (!position) throw new DomainError("NOT_FOUND", 404);
  const article = await tx.inventoryArticle.findFirst({
    where: { ...tenant, id: position.articleId },
    select: {
      articleType: true,
      lifecycle: true,
      salesEnabled: true,
      purchasingEnabled: true,
      stockMode: true,
    },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  if (!canTrackStock(article))
    throw new DomainError("ARTICLE_STOCK_DISABLED", 409);
  return { position, article };
}

/** Logistics supplies an immutable, scoped receipt component from its committed transaction. */
export async function postCustomerReturnInspectionReceipt(
  tx: DbTx,
  scope: Scope,
  raw: z.input<typeof input>,
) {
  await assertCustomerReturnStockAuthority(tx, scope);
  const accepted = input.parse(raw);
  const { originId, itemId, quantity } = accepted;
  const externalKey = receiptKey(originId);
  const movement = {
    externalKey,
    requestHash: hash(accepted),
    kind: customerReturnInspectionKinds.receipt,
    delta: 0,
    inspectionDelta: quantity,
    reason: originId,
  };
  const existing = await movementFor(tx, scope, externalKey);
  if (existing) return requireExactReplay(existing, { ...movement, itemId });

  const { position } = await stockPosition(tx, scope, itemId);
  return appendPhysicalStockMovement(
    tx,
    scope,
    position,
    movement,
    "inventory.customer_return.inspection_received",
  );
}

/** Restock or remove only units credited to the exact committed return receipt component. */
export async function postCustomerReturnStockDisposition(
  tx: DbTx,
  scope: Scope,
  raw: z.input<typeof dispositionInput>,
) {
  await assertCustomerReturnStockAuthority(tx, scope);
  const accepted = dispositionInput.parse(raw);
  const { originId, receiptOriginId, itemId, quantity, disposition } = accepted;
  const sourceKey = receiptKey(receiptOriginId);
  const externalKey =
    customerReturnInspectionKeyPrefix + "disposition:" + hash(originId);
  const movement = {
    externalKey,
    requestHash: hash(accepted),
    kind: customerReturnInspectionKinds[disposition],
    delta: disposition === "restock" ? quantity : 0,
    inspectionDelta: -quantity,
    reason: sourceKey,
  };
  const existing = await movementFor(tx, scope, externalKey);
  if (existing) return requireExactReplay(existing, { ...movement, itemId });

  const source = await movementFor(tx, scope, sourceKey);
  if (
    !source ||
    source.itemId !== itemId ||
    source.kind !== customerReturnInspectionKinds.receipt ||
    source.delta !== 0 ||
    source.inspectionDelta <= 0 ||
    source.reservedDelta !== 0 ||
    source.reason !== receiptOriginId
  )
    throw new DomainError("RETURN_INSPECTION_ORIGIN_INVALID", 409);
  const spent = await tx.financeStockMovement.aggregate({
    where: {
      ...scopedTo(scope),
      itemId,
      kind: {
        in: [
          customerReturnInspectionKinds.restock,
          customerReturnInspectionKinds.dispose,
        ],
      },
      reason: sourceKey,
    },
    _sum: { inspectionDelta: true },
  });
  if (quantity > source.inspectionDelta + (spent._sum.inspectionDelta ?? 0))
    throw new DomainError("RETURN_INSPECTION_QUANTITY_EXCEEDED", 409);

  const { position, article } = await stockPosition(tx, scope, itemId);
  if (disposition === "restock") {
    const blocked = articleOperations(article).stock;
    if (blocked) throw new DomainError(blocked, 409);
  }
  return appendPhysicalStockMovement(
    tx,
    scope,
    position,
    movement,
    disposition === "restock"
      ? "inventory.customer_return.restocked"
      : "inventory.customer_return.disposed",
  );
}
