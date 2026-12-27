import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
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
import {
  directOrderLines,
  requestDirectFulfillment,
  type DirectSalesRequestContext,
} from "../../../../../packages/schemas/src/direct-fulfillment.ts";
import { dropshippingCountry } from "../../../../../packages/schemas/src/purchasing-dropshipping.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { salesOrderDraftAddress } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { companyReference, requireCommercialPartner } from "../crm/contract.ts";
import {
  assertOfferReferences,
  requirePurchasableArticle,
} from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { orderDestination, orderSource } from "./operations-context.ts";
import { assertNoOrderAdvanceForAlternateFulfillment } from "./order-advances.ts";
import { READ, WRITE } from "./permissions.ts";
import { readSalesOrderProcess } from "./process-profiles.ts";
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
      releaseCompanyId: true,
      releaseSnapshot: true,
      releaseVersion: true,
      version: true,
      status: true,
      destination: true,
      directFulfillment: true,
      noChargeReplacement: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return order;
}

type DirectOrder = Awaited<ReturnType<typeof directOrder>>;
type BlockReason = NonNullable<DirectSalesRequestContext["blockReason"]>;

function isReleased(order: DirectOrder) {
  return (
    order.status !== "draft" && Boolean(order.offerId || order.releaseCompanyId)
  );
}

function requireReleased(order: DirectOrder) {
  if (!isReleased(order))
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);
}

class IneligibleDirectOrder extends DomainError {
  constructor(public readonly reason: "warehouse_touched" | "mixed_order") {
    super("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  }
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
  const consolidated = await tx.salesDeliverySource.findFirst({
    where,
    select: { deliveryId: true },
  });
  if (
    delivery ||
    consolidated ||
    lines.some(({ reserved, delivered, canceled }) =>
      [reserved, delivered, canceled].some(
        (quantity) => compareSalesQuantities(quantity, 0) !== 0,
      ),
    )
  )
    throw new IneligibleDirectOrder("warehouse_touched");
  if (
    !lines.length ||
    lines.some(
      ({ quantity, setVersionId, setSnapshot }) =>
        compareSalesQuantities(quantity, 0) <= 0 ||
        setVersionId !== null ||
        setSnapshot !== null,
    )
  )
    throw new IneligibleDirectOrder("mixed_order");
  return lines;
}

async function requireDirectCompany(
  tx: DbTx,
  scope: Scope,
  order: DirectOrder,
) {
  const source = await orderSource(tx, scope, order);
  const { counterpartyId } = await companyReference(
    tx,
    scope,
    source.companyId,
  );
  await requireCommercialPartner(tx, scope, counterpartyId);
  return source;
}

/** A trusted fulfillment caller already authorized the exact order. */
export async function assertDirectOrderPartnerMayCommit(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  const order = await directOrder(tx, scope, orderId);
  requireReleased(order);
  await assertNoOrderAdvanceForAlternateFulfillment(tx, scope, order.id);
  await requireDirectCompany(tx, scope, order);
}

const storedAddress = z.object({
  recipient: z.object({ name: z.string() }),
  address: salesOrderDraftAddress.optional(),
  documentAddresses: salesDocumentAddresses.optional(),
});
const shippingAddress = requestDirectFulfillment.shape.address;

async function directDestination(
  tx: DbTx,
  scope: Scope,
  order: DirectOrder,
  snapshot: unknown,
) {
  const destination = await orderDestination(tx, scope, order);
  const country = dropshippingCountry.safeParse(destination?.country);
  if (!country.success || destination?.kind !== "delivery")
    throw new DomainError("ORDER_DIRECT_DESTINATION_REQUIRED", 409);
  const document = storedAddress.parse(snapshot);
  const shipping = document.documentAddresses?.shipping;
  const structured = shipping ?? document.address;
  const address = structured
    ? shippingAddress.safeParse({
        name: shipping?.name ?? document.recipient.name,
        street: [
          [structured.street, structured.houseNumber].filter(Boolean).join(" "),
          structured.extra,
        ]
          .filter(Boolean)
          .join("\n"),
        postalCode: structured.postalCode,
        city: structured.city,
        country: structured.countryCode,
      })
    : null;
  if (address && (!address.success || address.data.country !== country.data))
    throw new DomainError("ORDER_DIRECT_DESTINATION_REQUIRED", 409);
  return { country: country.data, address: address?.data ?? null };
}

function sameDestination(
  stored: z.output<typeof shippingAddress>,
  submitted: z.output<typeof shippingAddress>,
) {
  const normalized = (value: string) =>
    value.trim().normalize("NFC").replace(/\s+/gu, " ");
  return (["name", "street", "postalCode", "city", "country"] as const).every(
    (field) => normalized(stored[field]) === normalized(submitted[field]),
  );
}

/** Use the existing project transaction. The caller creates the procurement handoff in that transaction. */
export async function claimDirectOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  expectedVersion: number,
  deliveryAddress?: z.output<typeof shippingAddress>,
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
  requireReleased(order);
  if (order.noChargeReplacement)
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  if (order.version !== expectedVersion)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  if (order.directFulfillment)
    throw new DomainError("ORDER_DIRECT_FULFILLMENT", 409);
  if (order.status !== "open")
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  await assertNoOrderAdvanceForAlternateFulfillment(tx, scope, order.id);
  const { companyId, snapshot } = await requireDirectCompany(tx, scope, order);
  const destination = await directDestination(tx, scope, order, snapshot);
  if (
    deliveryAddress &&
    (deliveryAddress.country !== destination.country ||
      (destination.address &&
        !sameDestination(destination.address, deliveryAddress)))
  )
    throw new DomainError("SHIPMENT_DESTINATION_MISMATCH", 409);
  const selections = await directSelections(tx, scope, order.id);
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
    ...(destination.address && { address: destination.address }),
  };
}

async function directSelections(tx: DbTx, scope: Scope, orderId: string) {
  if ((await readSalesOrderProcess(tx, scope, orderId))?.kind === "service")
    throw new IneligibleDirectOrder("mixed_order");
  const lines = await untouchedLines(tx, scope, orderId);
  const references = lines.map(({ articleId, itemId }) => {
    if (itemId) return { itemId };
    if (articleId) return { articleId };
    throw new IneligibleDirectOrder("mixed_order");
  });
  const articleTypes = await assertOfferReferences(
    tx,
    scope,
    references,
    "new",
  );
  if (articleTypes.some((type) => type !== "stock" && type !== "packaging"))
    throw new IneligibleDirectOrder("mixed_order");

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
    if (!concreteArticle) throw new IneligibleDirectOrder("mixed_order");
    return {
      lineId: line.id,
      articleId: concreteArticle,
      quantity: shipmentLineQuantity(line, line.quantity),
    };
  });
  const prepared = directOrderLines.safeParse(selections);
  if (!prepared.success) throw new IneligibleDirectOrder("mixed_order");
  for (const articleId of new Set(
    prepared.data.map(({ articleId }) => articleId),
  ))
    await requirePurchasableArticle(tx, scope, articleId);
  return prepared.data;
}

function requestBlock(error: unknown): BlockReason {
  if (error instanceof IneligibleDirectOrder) return error.reason;
  if (!(error instanceof DomainError)) throw error;
  if (error.code === "ORDER_DIRECT_DESTINATION_REQUIRED")
    return "destination_required";
  if (["FORBIDDEN", "MODULE_NOT_AVAILABLE"].includes(error.code))
    return "permission_required";
  if (
    error.code.startsWith("MODULE_") ||
    error.code === "ORGANIZATION_MODULE_DISABLED" ||
    error.code === "INVENTORY_DISABLED"
  )
    return "module_unavailable";
  if ([403, 404, 409, 422].includes(error.status)) return "mixed_order";
  throw error;
}

/** Read-only request state for the native Sales record. Foreign queue details stay with their owners. */
export async function readDirectOrderRequest(
  tx: DbTx,
  scope: Scope,
  orderId: string,
): Promise<DirectSalesRequestContext> {
  await requireModule(tx, scope);
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const authorized = moduleScope(actor, "sales");
  authorize(authorized, READ);
  const order = await directOrder(tx, scope, orderId);
  const base = {
    expectedVersion: order.version,
    country: null,
    address: null,
  };
  if (!can(authorized, WRITE))
    return { ...base, canRequest: false, blockReason: "permission_required" };
  if (order.directFulfillment)
    return { ...base, canRequest: false, blockReason: "already_claimed" };
  if (order.noChargeReplacement)
    return { ...base, canRequest: false, blockReason: "mixed_order" };
  if (!isReleased(order))
    return { ...base, canRequest: false, blockReason: "not_released" };
  if (order.status !== "open")
    return { ...base, canRequest: false, blockReason: "order_closed" };

  try {
    const { snapshot } = await requireDirectCompany(tx, scope, order);
    const destination = await directDestination(tx, scope, order, snapshot);
    await directSelections(tx, scope, order.id);
    return {
      expectedVersion: order.version,
      ...destination,
      canRequest: true,
      blockReason: null,
    };
  } catch (error) {
    return { ...base, canRequest: false, blockReason: requestBlock(error) };
  }
}

/** Purchasing may release only an untouched order from its committed, undispatched handoff. */
export async function releaseDirectOrder(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  await requireModule(tx, scope);
  const order = await directOrder(tx, scope, orderId);
  requireReleased(order);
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
  requireReleased(order);
  if (!order.directFulfillment || order.status !== "open")
    throw new DomainError("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT", 409);
  await assertNoOrderAdvanceForAlternateFulfillment(tx, scope, order.id);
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
  const { companyId, orderRevision } = await orderSource(tx, scope, order);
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
      orderRevision,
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
  await publishErpWorkflowEvent(tx, scope, "delivery_booked", "sales.delivery", deliveryId, {
    orderId: order.id, deliveryId,
  });
  return { deliveryId, companyId, lines, shipmentLines };
}
