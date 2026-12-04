import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { supplierReturnAddressSnapshot } from "../../../../../packages/schemas/src/purchasing-supplier-document.ts";
import { shippingAddress } from "../../../../../packages/schemas/src/customer-shipping.ts";
import { sourcePrice } from "../../../../../packages/schemas/src/purchasing.ts";
import type {
  CreateSupplierReturn,
  SupplierReturn,
  SupplierReturnPage,
} from "../../../../../packages/schemas/src/purchasing-returns.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  canReadSupplierDocumentSnapshot,
  resolveSupplierReturnAddress,
  supplierReturnAddressChoices,
} from "../crm/contract.ts";
import {
  assertSupplierReturnAuthority,
  postCommittedSupplierReturn,
  purchaseStockQuantity,
} from "../inventory/contract.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { ORDER_RETURN } from "./permissions.ts";

const scopedTo = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function found<T>(value: T | null | undefined): T {
  if (value == null) throw new DomainError("NOT_FOUND", 404);
  return value;
}

async function orderSupplierPartner(tx: DbTx, scope: Scope, orderId: string) {
  const where = scopedTo(scope);
  const order = found(
    await tx.purchasingOrder.findFirst({
      where: { ...where, id: orderId },
      select: { supplierId: true },
    }),
  );
  const supplier = found(
    await tx.purchasingSupplier.findFirst({
      where: { ...where, id: order.supplierId },
      select: { partnerId: true },
    }),
  );
  return supplier.partnerId;
}

export async function readSupplierReturnAddresses(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  q: string,
) {
  const partnerId = await orderSupplierPartner(tx, scope, orderId);
  return supplierReturnAddressChoices(tx, scope, partnerId, q);
}

async function orderReceiptLine(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  id: string,
) {
  return found(
    await tx.purchasingReceiptLine.findFirst({
      where: { ...scopedTo(scope), orderId, id },
    }),
  );
}

/** Resolve the immutable receipt and commercial facts for an already authorized order action. */
export async function supplierReturnSource(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  sourceReceiptLineId: string,
) {
  const receiptLine = await orderReceiptLine(
    tx,
    scope,
    orderId,
    sourceReceiptLineId,
  );
  const where = scopedTo(scope);
  const [order, orderLine] = await Promise.all([
    tx.purchasingOrder.findFirst({
      where: { ...where, id: orderId },
      select: { draftId: true, shipTo: true },
    }),
    tx.purchasingOrderLine.findFirst({
      where: { ...where, orderId, id: receiptLine.orderLineId },
      select: { articleId: true, draftLineId: true },
    }),
  ]);
  const { articleId, draftLineId } = found(orderLine);
  const { draftId, shipTo } = found(order);
  const draftLine = found(
    await tx.purchasingOrderDraftLine.findFirst({
      where: { ...where, id: draftLineId, draftId, articleId },
      select: { priceSnapshot: true },
    }),
  );
  const price = sourcePrice.parse(draftLine.priceSnapshot);
  if (
    purchaseStockQuantity(receiptLine.quantity.toFixed(6), price) !==
    receiptLine.stockQuantity
  )
    throw new DomainError("SUPPLIER_RETURN_ORIGIN_INVALID", 409);
  return {
    receiptLine,
    orderLine: { articleId, draftLineId },
    price,
    country: shippingAddress.parse(shipTo).country,
  };
}

type ReturnHeader = Omit<
  SupplierReturn,
  "returnedAt" | "lines" | "destinationAddress"
> & {
  returnedAt: Date;
  destinationAddress: Prisma.JsonValue | null;
};

async function projectSupplierReturns(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  returns: ReturnHeader[],
): Promise<SupplierReturn[]> {
  if (!returns.length) return [];
  const where = { ...scopedTo(scope), orderId };
  const lines = await tx.purchasingSupplierReturnLine.findMany({
    where: { ...where, returnId: { in: returns.map(({ id }) => id) } },
    orderBy: { sourceReceiptLineId: "asc" },
  });
  const originals = await tx.purchasingReceiptLine.findMany({
    where: {
      ...where,
      id: { in: lines.map(({ sourceReceiptLineId }) => sourceReceiptLineId) },
    },
    select: { id: true, orderLineId: true, stockPositionId: true },
  });
  const bySource = new Map(originals.map((line) => [line.id, line]));
  const showAddresses =
    returns.some(({ destinationAddress }) => destinationAddress !== null) &&
    (await canReadSupplierDocumentSnapshot(tx, scope));
  return returns.map(
    ({
      id,
      requestId,
      destinationCountry,
      destinationAddress,
      reason,
      returnedAt,
    }) => ({
      id,
      orderId,
      requestId,
      destinationCountry,
      ...(showAddresses &&
        destinationAddress !== null && {
          destinationAddress:
            supplierReturnAddressSnapshot.parse(destinationAddress),
        }),
      reason,
      returnedAt: returnedAt.toISOString(),
      lines: lines
        .filter((line) => line.returnId === id)
        .map((line) => {
          const { orderLineId, stockPositionId } = found(
            bySource.get(line.sourceReceiptLineId),
          );
          return {
            id: line.id,
            movementId: line.id,
            sourceReceiptLineId: line.sourceReceiptLineId,
            orderLineId,
            stockPositionId,
            quantity: line.quantity.toFixed(6),
            stockQuantity: line.stockQuantity,
          };
        }),
    }),
  );
}

export async function readSupplierReturn(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  requestId: string,
) {
  const row = found(
    await tx.purchasingSupplierReturn.findFirst({
      where: { ...scopedTo(scope), orderId, requestId },
    }),
  );
  return found((await projectSupplierReturns(tx, scope, orderId, [row]))[0]);
}

export async function listSupplierReturns(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  page: number,
): Promise<SupplierReturnPage> {
  const where = { ...scopedTo(scope), orderId };
  found(
    await tx.purchasingOrder.findFirst({
      where: { ...scopedTo(scope), id: orderId },
      select: { id: true },
    }),
  );
  const pageSize = 10;
  const [rows, total] = await Promise.all([
    tx.purchasingSupplierReturn.findMany({
      where,
      orderBy: [{ returnedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    tx.purchasingSupplierReturn.count({ where }),
  ]);
  return {
    items: await projectSupplierReturns(tx, scope, orderId, rows),
    page,
    pageSize,
    total,
  };
}

async function returnedAmounts(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  receiptLineIds: string[],
) {
  const rows = await tx.purchasingSupplierReturnLine.groupBy({
    by: ["sourceReceiptLineId"],
    where: {
      ...scopedTo(scope),
      orderId,
      sourceReceiptLineId: { in: receiptLineIds },
    },
    _sum: { quantity: true, stockQuantity: true },
  });
  return new Map(
    rows.map(({ sourceReceiptLineId, _sum }) => [sourceReceiptLineId, _sum]),
  );
}

export async function readSupplierReturnableQuantity(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  lineId: string,
) {
  const source = await orderReceiptLine(tx, scope, orderId, lineId);
  const returned = (await returnedAmounts(tx, scope, orderId, [lineId])).get(
    lineId,
  );
  return {
    quantity: source.quantity.minus(returned?.quantity ?? 0).toFixed(6),
    stockQuantity: source.stockQuantity - (returned?.stockQuantity ?? 0),
  };
}

/** Resolve the current actor's already recorded return line for Inventory. */
export async function supplierReturnOrigin(
  tx: DbTx,
  scope: Scope,
  lineId: string,
) {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RETURN);
  const where = scopedTo(actor);
  const line = found(
    await tx.purchasingSupplierReturnLine.findFirst({
      where: { ...where, id: lineId },
    }),
  );
  const header = found(
    await tx.purchasingSupplierReturn.findFirst({
      where: {
        ...where,
        id: line.returnId,
        orderId: line.orderId,
        returnedBy: actor.userId,
      },
      select: { id: true, destinationCountry: true },
    }),
  );
  const { receiptLine, orderLine, price } = await supplierReturnSource(
    tx,
    actor,
    line.orderId,
    line.sourceReceiptLineId,
  );
  if (
    !isErpCountryCode(header.destinationCountry) ||
    purchaseStockQuantity(line.quantity.toFixed(6), price) !==
      line.stockQuantity
  )
    throw new DomainError("SUPPLIER_RETURN_ORIGIN_INVALID", 409);
  return {
    orderId: line.orderId,
    returnId: header.id,
    receiptId: receiptLine.receiptId,
    sourceReceiptLineId: receiptLine.id,
    sourceStockQuantity: receiptLine.stockQuantity,
    articleId: orderLine.articleId,
    stockPositionId: receiptLine.stockPositionId,
    stockQuantity: line.stockQuantity,
    baseUnitCode: price.baseUnitCode,
    destinationCountry: header.destinationCountry,
  };
}

export async function recordSupplierReturn(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: CreateSupplierReturn,
): Promise<SupplierReturn> {
  const actor = await requirePurchaseOrderActor(tx, scope, ORDER_RETURN);
  await assertSupplierReturnAuthority(tx, actor);
  const where = scopedTo(actor);
  const lines = input.lines
    .map(({ sourceReceiptLineId, quantity }) => ({
      sourceReceiptLineId,
      quantity: new Prisma.Decimal(quantity).toFixed(6),
    }))
    .sort((a, b) => a.sourceReceiptLineId.localeCompare(b.sourceReceiptLineId));
  const { requestId, reason, destinationCountry, destinationAddress } = input;
  const requestHash = hash({
    orderId,
    reason,
    destinationCountry,
    lines,
    ...(destinationAddress && { destinationAddress }),
  });
  const prior = await tx.purchasingSupplierReturn.findFirst({
    where: { ...where, requestId },
  });
  if (prior) {
    if (prior.orderId !== orderId || prior.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return found(
      (await projectSupplierReturns(tx, actor, orderId, [prior]))[0],
    );
  }
  if (!isErpCountryCode(destinationCountry))
    throw new DomainError("SUPPLIER_RETURN_COUNTRY_INVALID", 422);
  const savedAddress = destinationAddress
    ? await resolveSupplierReturnAddress(
        tx,
        actor,
        await orderSupplierPartner(tx, actor, orderId),
        destinationAddress,
      )
    : null;
  if (savedAddress && savedAddress.address.countryCode !== destinationCountry)
    throw new DomainError("SUPPLIER_RETURN_ADDRESS_COUNTRY_MISMATCH", 422);
  const returned = await returnedAmounts(
    tx,
    actor,
    orderId,
    lines.map(({ sourceReceiptLineId }) => sourceReceiptLineId),
  );
  const returnId = randomUUID();
  const prepared = await Promise.all(
    lines.map(async ({ sourceReceiptLineId, quantity }) => {
      const { receiptLine, price } = await supplierReturnSource(
        tx,
        actor,
        orderId,
        sourceReceiptLineId,
      );
      const stockQuantity = purchaseStockQuantity(quantity, price);
      if (
        stockQuantity >
        receiptLine.stockQuantity -
          (returned.get(sourceReceiptLineId)?.stockQuantity ?? 0)
      )
        throw new DomainError("SUPPLIER_RETURN_EXCEEDS_RECEIPT", 409);
      return {
        ...where,
        id: randomUUID(),
        orderId,
        returnId,
        sourceReceiptLineId,
        quantity: new Prisma.Decimal(quantity),
        stockQuantity,
      };
    }),
  );
  const row = await tx.purchasingSupplierReturn.create({
    data: {
      ...where,
      id: returnId,
      orderId,
      requestId,
      requestHash,
      reason,
      destinationCountry,
      ...(savedAddress && { destinationAddress: savedAddress }),
      returnedBy: actor.userId,
    },
  });
  await tx.purchasingSupplierReturnLine.createMany({ data: prepared });
  for (const line of prepared)
    await postCommittedSupplierReturn(tx, actor, line.id);
  await audit(tx, actor, "purchasing.supplier_return.posted", returnId, {
    orderId,
    lines: prepared.length,
  });
  return found((await projectSupplierReturns(tx, actor, orderId, [row]))[0]);
}
