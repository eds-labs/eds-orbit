import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { salesQuantityDecimal } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CustomerReplacementFulfillment } from "../../../../../packages/schemas/src/customer-return-replacement.ts";
import { salesLineUnitCode } from "../../../../../packages/schemas/src/sales-line.ts";
import { salesOrderDraftAddress } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { formatMicros } from "../finance/contract.ts";
import {
  assertProductOperation,
  itemReference,
} from "../inventory/contract.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { requireModule } from "./gate.ts";
import {
  regulatoryItems,
  readOrderSource,
  saleDestination,
} from "./operations-context.ts";
import { readOrderReservations } from "./order-reservations.ts";
import { READ, WRITE } from "./permissions.ts";
import { offerSnapshot, orderView } from "./service.ts";
import {
  enableSetSalesWrites,
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
  storedSetSnapshot,
} from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const invalidSource = () =>
  new DomainError("SALES_REPLACEMENT_SOURCE_INVALID", 409);
const frozenAddress = z.object({ address: salesOrderDraftAddress.optional() });

async function salesAuthority(
  tx: DbTx,
  s: Scope,
  permission: typeof READ | typeof WRITE,
) {
  await requireModule(tx, s);
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor) throw missing();
  const sales = moduleScope(actor, "sales");
  authorize(sales, permission);
  return sales;
}

export function assertCustomerReplacementSalesWrite(tx: DbTx, s: Scope) {
  return salesAuthority(tx, s, WRITE);
}

export async function canApproveCustomerReplacement(tx: DbTx, s: Scope) {
  try {
    await assertCustomerReplacementSalesWrite(tx, s);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

async function replacementSalesRead(tx: DbTx, s: Scope) {
  try {
    return await salesAuthority(tx, s, READ);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return null;
    throw error;
  }
}

/** Resolve one physical position against the exact released order revision in the delivery. */
export async function prepareCustomerReplacement(
  tx: DbTx,
  s: Scope,
  input: { deliveryId: string; lineId: string; quantity: number },
) {
  await assertCustomerReplacementSalesWrite(tx, s);
  const { deliveryId, lineId, quantity } = input;
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1_000_000)
    throw invalidSource();
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...tenant(s), id: deliveryId },
    select: {
      id: true,
      orderId: true,
      orderRevision: true,
      lines: true,
      destination: true,
    },
  });
  if (!delivery) throw missing();

  const recorded = recordedDeliveryPositions.safeParse(delivery.lines);
  const matching = recorded.success
    ? recorded.data.filter((position) => position.lineId === lineId)
    : [];
  const position = matching.length === 1 ? matching[0] : undefined;
  if (!position) throw invalidSource();
  const sources = (await readDeliverySourceGroups(tx, s, [delivery])).get(
    deliveryId,
  );
  const originalOrderId = deliveryPositionOrderId(position, delivery, sources);
  if (!originalOrderId) throw invalidSource();
  const association = sources?.find(
    ({ orderId }) => orderId === originalOrderId,
  );
  const revision = association
    ? association.orderRevision
    : delivery.orderRevision;
  if (position.orderRevision != null && position.orderRevision !== revision)
    throw invalidSource();

  const [line, order, original] = await Promise.all([
    tx.financeSaleLine.findFirst({
      where: { ...tenant(s), orderId: originalOrderId, id: lineId },
    }),
    tx.financeSaleOrder.findFirst({
      where: { ...tenant(s), id: originalOrderId },
      select: { externalKey: true },
    }),
    readOrderSource(tx, s, originalOrderId, revision ?? null),
  ]);
  if (!line || !order || (!line.itemId && !line.setSnapshot))
    throw invalidSource();
  if (quantity > shipmentLineQuantity(line, position.quantity))
    throw invalidSource();

  const parsed = offerSnapshot.safeParse(original.snapshot);
  const sourceIndex = original.lineIds
    ? original.lineIds.indexOf(line.id)
    : line.position;
  const frozenLine = parsed.success
    ? parsed.data.lines[sourceIndex]
    : undefined;
  if (!parsed.success || !frozenLine) throw invalidSource();
  const frozen = parsed.data;
  const destination = saleDestination.safeParse(
    delivery.destination ?? frozen.destination,
  );
  if (destination.success && destination.data.kind === "service")
    throw invalidSource();
  const fulfilment = destination.success
    ? destination.data
    : saleDestination.parse({
        kind: "delivery",
        country: frozen.recipient.country,
      });

  const set = storedSetSnapshot(line);
  const boundUnit = storedSalesUnitSnapshot(line);
  // A return is confirmed in physical units. A single item from a carton
  // can be an exact replacement even when a fractional carton cannot be stored.
  const unit = set
    ? (boundUnit?.unitCode ?? frozenLine.unitCode ?? frozenLine.unit ?? "set")
    : (boundUnit?.baseUnitCode ??
      frozenLine.unitCode ??
      frozenLine.unit ??
      (line.itemId && (await itemReference(tx, s, line.itemId)).unit));
  const commercialUnitCode = salesLineUnitCode.safeParse(unit);
  if (!commercialUnitCode.success) throw invalidSource();
  const unitSnapshot = {
    unitCode: commercialUnitCode.data,
    baseUnitCode: commercialUnitCode.data,
    numerator: "1",
    denominator: "1",
    baseQuantity: quantity,
  };
  return {
    originalDeliveryId: delivery.id,
    originalOrderId,
    originalOrderLineId: line.id,
    originalOrderRevision: original.orderRevision,
    originalOrderReference: order.externalKey,
    commercialQuantity: quantity,
    commercialUnitCode: commercialUnitCode.data,
    companyId: original.companyId,
    destination: fulfilment,
    sourceLine: line,
    frozen,
    frozenLine,
    address: frozenAddress.safeParse(original.snapshot).data?.address,
    deliveryDetails: original.deliveryDetails,
    set,
    unitSnapshot,
  };
}

type PreparedReplacement = Awaited<
  ReturnType<typeof prepareCustomerReplacement>
>;

/** Materialize the approved obligation. Standard Sales actions own reservation and dispatch. */
export async function createCustomerReplacement(
  tx: DbTx,
  s: Scope,
  {
    replacementId,
    prepared,
  }: { replacementId: string; prepared: PreparedReplacement },
) {
  await assertCustomerReplacementSalesWrite(tx, s);
  const {
    originalOrderId,
    originalDeliveryId,
    originalOrderLineId,
    commercialQuantity,
    companyId,
    destination,
    sourceLine,
    frozen,
    frozenLine,
    address,
    deliveryDetails,
    set,
    unitSnapshot,
  } = prepared;
  const replacementOrderId = randomUUID();
  const replacementOrderLineId = randomUUID();
  const replacementOrderReference = `REP-${replacementOrderId.toUpperCase()}`;
  const unitNet = formatMicros(0n, frozen.currency);
  const zeroAmounts = {
    net: unitNet,
    tax: unitNet,
    gross: unitNet,
    discount: unitNet,
  };
  const amounts = {
    currency: frozen.currency,
    lines: [{ ...zeroAmounts, effectiveUnitNet: unitNet }],
    totals: zeroAmounts,
  };
  const line = {
    id: replacementOrderLineId,
    description: frozenLine.description,
    ...(frozenLine.articleName && { articleName: frozenLine.articleName }),
    ...(frozenLine.salesDescription && {
      salesDescription: frozenLine.salesDescription,
    }),
    ...(sourceLine.itemId
      ? { itemId: sourceLine.itemId }
      : { articleId: sourceLine.articleId }),
    unit: unitSnapshot.unitCode,
    unitSnapshot,
    ...(set && { setLocation: set.location }),
    quantity: commercialQuantity,
    unitNet,
    taxBasisPoints: 0,
  };
  const commercialLine = {
    ...sourceLine,
    id: replacementOrderLineId,
    unitSnapshot,
    unitNet,
    taxBasisPoints: 0,
  };
  const items = await regulatoryItems(tx, s, [
    { line: commercialLine, quantity: commercialQuantity },
  ]);
  if (items.length)
    await assertProductOperation(tx, s, {
      action: "order",
      items,
      destinationCountry: destination.country,
      reference: { kind: "order", id: replacementOrderId },
    });

  const snapshot = offerSnapshot.parse({
    businessType: frozen.businessType,
    currency: frozen.currency,
    contentLanguage: frozen.contentLanguage,
    recipient: frozen.recipient,
    documentAddresses: frozen.documentAddresses,
    destination,
    amounts,
    lines: [{ ...line, unitNet, effectiveUnitNet: unitNet }],
  });
  const releasedAt = new Date();
  await tx.financeSaleOrder.create({
    data: {
      ...ids(s),
      id: replacementOrderId,
      externalKey: replacementOrderReference,
      status: "open",
      noChargeReplacement: true,
      draftRequestId: replacementId,
      draftRequestHash: hash({
        ...tenant(s),
        replacementId,
        originalOrderId,
        originalDeliveryId,
        originalOrderLineId,
        commercialQuantity,
      }),
      version: 2,
      releaseVersion: 2,
      releaseCompanyId: companyId,
      releasedAt,
      releasedBy: s.userId,
      releaseSnapshot: json({
        ...snapshot,
        ...(address && { address }),
        ...(deliveryDetails && { deliveryDetails }),
      }),
      destination: json(destination),
    },
  });
  if (set) await enableSetSalesWrites(tx);
  await tx.financeSaleLine.create({
    data: {
      ...ids(s),
      id: replacementOrderLineId,
      orderId: replacementOrderId,
      itemId: sourceLine.itemId,
      articleId: sourceLine.articleId,
      position: 0,
      description: line.description,
      articleName: line.articleName,
      salesDescription: line.salesDescription,
      quantity: salesQuantityDecimal(commercialQuantity),
      unitNet,
      taxBasisPoints: 0,
      unitSnapshot: json(unitSnapshot),
      ...(set && { setVersionId: set.versionId, setSnapshot: json(set) }),
    },
  });
  await audit(
    tx,
    s,
    "sales.customer_replacement.released",
    replacementOrderId,
    {
      replacementId,
      originalOrderId,
      originalDeliveryId,
      originalOrderLineId,
    },
  );
  const evidence = { orderId: replacementOrderId, orderVersion: 2 };
  await publishErpWorkflowEvent(tx, s, "order_created", "sales.order", replacementOrderId, evidence);
  await publishErpWorkflowEvent(tx, s, "order_released", "sales.order", replacementOrderId, evidence);
  return {
    replacementOrderId,
    replacementOrderLineId,
    replacementOrderReference,
  };
}

export async function readCustomerReplacementOrderReferences(
  tx: DbTx,
  s: Scope,
  orderIds: readonly string[],
) {
  if (!orderIds.length || !(await replacementSalesRead(tx, s)))
    return new Map<string, string>();
  const orders = await tx.financeSaleOrder.findMany({
    where: { ...tenant(s), id: { in: [...orderIds] } },
    select: { id: true, externalKey: true },
  });
  return new Map(orders.map((order) => [order.id, order.externalKey]));
}

/** Expose the replacement order's own native inventory and delivery progress. */
export async function readCustomerReplacementOrder(
  tx: DbTx,
  s: Scope,
  replacementOrderId: string,
  replacementOrderLineId: string,
): Promise<CustomerReplacementFulfillment | null> {
  const sales = await replacementSalesRead(tx, s);
  if (!sales) return null;
  const order = await orderView(tx, sales, replacementOrderId);
  const sold = order.lines.find(({ id }) => id === replacementOrderLineId);
  if (!order.noChargeReplacement || !sold?.unitSnapshot) return null;
  let shortageQuantity: number | null = null;
  try {
    const { lines } = await readOrderReservations(tx, sales, order.id);
    const reservation = lines.find(({ lineId }) => lineId === sold.id);
    if (reservation?.positions.length) {
      // Only whole base units (or complete frozen sets) can be reserved here.
      const reservable = Math.min(
        ...reservation.positions.map(({ available, quantityPerSet }) =>
          Math.floor(available / (quantityPerSet ?? 1)),
        ),
      );
      shortageQuantity = Math.max(
        0,
        Number(sold.outstanding) -
          Number(sold.reserved) -
          Math.max(0, reservable),
      );
    }
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      (![403, 404].includes(error.status) &&
        error.code !== "RESERVATION_POSITION_UNAVAILABLE")
    ) {
      throw error;
    }
  }
  return {
    orderReference: order.externalKey,
    unitCode: sold.unitSnapshot.unitCode,
    orderedQuantity: sold.quantity,
    reservedQuantity: sold.reserved,
    deliveredQuantity: sold.delivered,
    openQuantity: sold.outstanding,
    shortageQuantity,
    deliveries: order.deliveries
      .filter(({ lines }) =>
        recordedDeliveryPositions
          .parse(lines)
          .some(({ lineId }) => lineId === sold.id),
      )
      .map(({ id, externalKey }) => ({ id, reference: externalKey })),
  };
}
