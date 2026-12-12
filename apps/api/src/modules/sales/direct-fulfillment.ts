import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  day,
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { companyReference, requireCommercialPartner } from "../crm/contract.ts";
import {
  assertOfferReferences,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { orderDestination } from "./operations-context.ts";
import { WRITE } from "./permissions.ts";
import { shipmentLineQuantity } from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function directOrder(tx: DbTx, scope: Scope, orderId: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: {
      id: true,
      offerId: true,
      version: true,
      status: true,
      destination: true,
      directFulfillment: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (!order.offerId || order.status === "draft")
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);
  return { ...order, offerId: order.offerId };
}

async function untouchedLines(tx: DbTx, scope: Scope, orderId: string) {
  const where = { ...tenant(scope), orderId };
  const lines = await tx.financeSaleLine.findMany({
    where,
    select: {
      id: true,
      itemId: true,
      articleId: true,
      quantity: true,
      reserved: true,
      delivered: true,
      canceled: true,
      setVersionId: true,
      setSnapshot: true,
      unitSnapshot: true,
    },
    orderBy: { position: "asc" },
  });
  const delivery = await tx.financeDelivery.findFirst({
    where,
    select: { id: true },
  });
  if (
    delivery ||
    !lines.length ||
    lines.some(
      ({
        quantity,
        reserved,
        delivered,
        canceled,
        setVersionId,
        setSnapshot,
      }) =>
        compareSalesQuantities(quantity, 0) <= 0 ||
        compareSalesQuantities(reserved, 0) !== 0 ||
        compareSalesQuantities(delivered, 0) !== 0 ||
        compareSalesQuantities(canceled, 0) !== 0 ||
        setVersionId !== null ||
        setSnapshot !== null,
    )
  )
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  return lines;
}

async function orderCompany(tx: DbTx, scope: Scope, offerId: string) {
  const offer = await tx.financeSaleOffer.findFirst({
    where: { ...tenant(scope), id: offerId },
    select: { companyId: true },
  });
  if (!offer) throw new DomainError("NOT_FOUND", 404);
  return offer.companyId;
}

async function requireDirectCompany(tx: DbTx, scope: Scope, offerId: string) {
  const companyId = await orderCompany(tx, scope, offerId);
  const { counterpartyId } = await companyReference(tx, scope, companyId);
  await requireCommercialPartner(tx, scope, counterpartyId);
  return companyId;
}

/** A trusted fulfillment caller already authorized the exact order. */
export async function assertDirectOrderPartnerMayCommit(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  const order = await directOrder(tx, scope, orderId);
  await requireDirectCompany(tx, scope, order.offerId);
}

/** Use the existing project transaction. The caller creates the procurement handoff in that transaction. */
export async function claimDirectOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  expectedVersion: number,
) {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  authorize(moduleScope(actor, "sales"), WRITE);

  const order = await directOrder(tx, scope, orderId);
  if (order.version !== expectedVersion)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  if (order.directFulfillment)
    throw new DomainError("ORDER_DIRECT_FULFILLMENT", 409);
  if (order.status !== "open")
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  const companyId = await requireDirectCompany(tx, scope, order.offerId);
  const destination = await orderDestination(tx, scope, order);
  if (destination?.kind !== "delivery")
    throw new DomainError("ORDER_DIRECT_DESTINATION_REQUIRED", 409);

  const lines = await untouchedLines(tx, scope, order.id);
  const references = lines.map(({ articleId, itemId }) => {
    if (itemId) return { itemId };
    if (articleId) return { articleId };
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  });
  const articleTypes = await assertOfferReferences(
    tx,
    scope,
    references,
    "new",
  );
  if (articleTypes.some((type) => type !== "stock" && type !== "packaging"))
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);

  const stockIds = [
    ...new Set(lines.flatMap(({ itemId }) => (itemId ? [itemId] : []))),
  ];
  const stock = stockIds.length
    ? await tx.financeStockItem.findMany({
        where: { ...tenant(scope), id: { in: stockIds } },
        select: { id: true, articleId: true },
      })
    : [];
  const stockArticles = new Map(
    stock.map(({ id, articleId }) => [id, articleId]),
  );
  const selections = lines.map((line) => {
    const concreteArticle = line.itemId
      ? stockArticles.get(line.itemId)
      : line.articleId;
    if (!concreteArticle)
      throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
    return {
      lineId: line.id,
      articleId: concreteArticle,
      quantity: shipmentLineQuantity(line, line.quantity),
    };
  });
  for (const articleId of new Set(selections.map(({ articleId }) => articleId)))
    await requirePurchasableArticle(tx, scope, articleId);
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...tenant(scope),
      id: order.id,
      version: expectedVersion,
      directFulfillment: false,
    },
    data: { directFulfillment: true, version: { increment: 1 } },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  await audit(tx, scope, "sales.order.direct_fulfillment_claimed", order.id, {
    country: destination.country,
    lineCount: selections.length,
  });
  return {
    orderId: order.id,
    companyId,
    country: destination.country,
    lines: selections,
  };
}

/** Purchasing may release only an untouched order from its committed, undispatched handoff. */
export async function releaseDirectOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  await requireModule(tx, scope);
  const order = await directOrder(tx, scope, orderId);
  if (!order.directFulfillment || order.status !== "open")
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  await untouchedLines(tx, scope, order.id);
  await tx.financeSaleOrder.update({
    where: { id: order.id },
    data: { directFulfillment: false, version: { increment: 1 } },
  });
  await audit(
    tx,
    scope,
    "sales.order.direct_fulfillment_released",
    order.id,
    {},
  );
}

/** A committed supplier dispatch produces the native commercial delivery without a warehouse posting. */
export async function completeDirectOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  expectedCountry: string,
  dispatchedOn = new Date().toISOString().slice(0, 10),
) {
  await requireModule(tx, scope);
  const order = await directOrder(tx, scope, orderId);
  if (!order.directFulfillment || order.status !== "open")
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  const destination = await orderDestination(tx, scope, order);
  if (
    destination?.kind !== "delivery" ||
    destination.country !== expectedCountry
  )
    throw new DomainError("ORDER_DIRECT_DESTINATION_REQUIRED", 409);
  const saleLines = await untouchedLines(tx, scope, order.id);
  const lines = saleLines.map(({ id, quantity }) => ({
    lineId: id,
    quantity: normalizeSalesQuantity(quantity),
  }));
  const shipmentLines = saleLines.map((line) => ({
    lineId: line.id,
    quantity: shipmentLineQuantity(line, line.quantity),
  }));
  const companyId = await orderCompany(tx, scope, order.offerId);
  const deliveryId = randomUUID();
  const deliveredOn = new Date(day.parse(dispatchedOn));
  for (const { lineId, quantity } of lines) {
    await tx.financeSaleLine.update({
      where: { id: lineId },
      data: { delivered: salesQuantityDecimal(quantity) },
    });
  }
  await tx.financeDelivery.create({
    data: {
      ...ids(scope),
      id: deliveryId,
      orderId: order.id,
      directFulfillment: true,
      externalKey: `direct-fulfillment:${deliveryId}`,
      requestHash: hash({
        orderId: order.id,
        dispatchedOn,
        destination,
        lines,
      }),
      deliveredOn,
      destination: json(destination),
      lines: json(lines),
    },
  });
  await tx.financeSaleOrder.update({
    where: { id: order.id },
    data: { status: "closed", version: { increment: 1 } },
  });
  await audit(tx, scope, "sales.delivered", deliveryId, {
    orderId: order.id,
    directFulfillment: true,
  });
  return { deliveryId, companyId, lines, shipmentLines };
}
