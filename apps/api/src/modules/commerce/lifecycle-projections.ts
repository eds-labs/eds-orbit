import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { addSalesQuantities, compareSalesQuantities, salesQuantityDecimal } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { lifecycleQuoteInput, lifecycleQuote, lifecycleReported, lifecycleShipments } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../platform/shared.ts";
import { automaticDocumentTaxContext, displaySalesShippingCharge, resolveDocumentTaxes, resolveOrderShippingCharge, releasedOrderSnapshot } from "../sales/contract.ts";
import { commerceTenant } from "./contract.ts";
import { lifecycleOrder, lifecycleRecord, lifecycleView } from "./lifecycle-inbox.ts";
import { resolveLifecycleMethod } from "./lifecycle-methods.ts";
import { commerceNotFound } from "./records.ts";

const parcelLines = z.array(z.object({ lineId: z.uuid(), quantity: z.int().positive() }));
const resultLinks = z.object({ nativeRef: z.uuid().optional(), advance: z.boolean().optional(), returnIds: z.array(z.uuid()).optional() });

export async function orderParcels(tx: DbTx, scope: Scope, channelId: string, orderRef: string) {
  const tenant = commerceTenant(scope);
  const order = await lifecycleOrder(tx, scope, channelId, orderRef);
  if (!order) throw commerceNotFound();
  if (!order.orderId) return { order, orders: [], parcels: [] };
  const links = await tx.commerceOrderLineLink.findMany({
    where: { ...tenant, importId: orderRef }, select: { draftLineId: true, externalLineId: true },
  });
  const orders = await tx.financeSaleLine.findMany({
    where: { ...tenant, orderId: order.orderId, sourceDraftLineId: { in: links.map(row => row.draftLineId) } },
  });
  const list = await tx.salesDeliverySource.findMany({ where: { ...tenant, orderId: order.orderId }, select: { deliveryId: true } });
  const deliveries = await tx.financeDelivery.findMany({
    where: { ...tenant, OR: [{ orderId: order.orderId }, { id: { in: list.map(row => row.deliveryId) } }] }, select: { id: true },
  });
  const parcels = await tx.financeShipment.findMany({
    where: { ...tenant, deliveryId: { in: deliveries.map(row => row.id) }, originShipmentId: null },
    select: { id: true, lines: true, carrier: true, deliveryId: true, externalKey: true, bookingState: true,
      status: true, cancellationState: true, handedOverAt: true, trackingNumber: true },
    orderBy: { id: "asc" }, take: 501,
  });
  if (parcels.length > 500) throw new DomainError("COMMERCE_SHIPMENT_LIMIT", 409);
  const externalByDraft = new Map(links.map(line => [line.draftLineId, line.externalLineId]));
  const externalByLine = new Map(orders.map(line => [line.id, externalByDraft.get(line.sourceDraftLineId!)!]));
  return { order, orders, parcels: parcels.flatMap(row => {
    const positions = parcelLines.safeParse(row.lines).data;
    if (!positions?.length || positions.some(line => !externalByLine.has(line.lineId))) return [];
    return [{ ...row, positions: positions.map(line => ({ ...line, externalLineId: externalByLine.get(line.lineId)! })) }];
  }) };
}

export async function lifecycleShipmentsForOrder(tx: DbTx, scope: Scope, channelId: string, orderRef: string) {
  await assertModuleEnabled(tx, scope, "sales");
  await assertModuleEnabled(tx, scope, "logistics");
  const tenant = commerceTenant(scope);
  const { order, orders, parcels } = await orderParcels(tx, scope, channelId, orderRef);
  const events = await tx.financeTrackingEvent.findMany({
    where: { ...tenant, shipmentId: { in: parcels.map(row => row.id) }, notified: true },
    select: { shipmentId: true, transportVerified: true, state: true, occurredAt: true }, orderBy: { occurredAt: "asc" },
  });
  const readiness = order.orderId && await tx.erpWorkflowReadiness.findFirst({
    where: { ...tenant, orderId: order.orderId }, select: { ready: true },
  });
  const physical = orders.filter(line => line.itemId || line.setVersionId);
  const shipped = new Map<string, number>();
  const items = parcels.map(parcel => {
    const eventsForParcel = events.filter(row => row.shipmentId === parcel.id);
    const first = eventsForParcel.find(row => row.transportVerified);
    const departure = parcel.handedOverAt ?? first?.occurredAt;
    const delivered = departure && eventsForParcel.find(row => row.state === "delivered" &&
      (row.transportVerified || row.occurredAt >= departure));
    const active = parcel.cancellationState === "active";
    if (active && departure)
      for (const { lineId, quantity } of parcel.positions) shipped.set(lineId, (shipped.get(lineId) ?? 0) + quantity);
    return {
      deliveryRef: parcel.deliveryId, shipmentRef: parcel.id, parcelRef: parcel.id,
      externalShipmentRef: active && departure ? parcel.externalKey : null,
      state: !active ? "cancelled" : delivered ? "delivered" : departure ? "shipped"
        : parcel.bookingState === "booked" ? "booked" : "planned",
      carrier: active && departure ? parcel.carrier : null,
      trackingNumber: active && departure ? parcel.trackingNumber : null,
      trackingStatus: active && departure ? parcel.status : null,
      shippedAt: active && departure ? departure.toISOString() : null,
      deliveredAt: active && delivered ? delivered.occurredAt.toISOString() : null,
      lines: parcel.positions.map(({ quantity, externalLineId }) => ({ quantity: String(quantity), externalLineId })),
    };
  });
  const fulfillment = shipped.size === 0 ? "none" : physical.length && physical.every(line =>
    compareSalesQuantities(addSalesQuantities(shipped.get(line.id) ?? 0, line.canceled), line.quantity) >= 0)
    ? "complete" : "partial";
  return lifecycleShipments.parse({ orderRef, items, fulfillment, readiness: readiness ? readiness.ready ? "ready" : "waiting" : null });
}

export async function lifecycleShippingQuote(tx: DbTx, scope: Scope, channelId: string, raw: unknown) {
  const input = lifecycleQuoteInput.parse(raw);
  const order = await lifecycleOrder(tx, scope, channelId, input.orderRef);
  if (!order?.orderId) throw commerceNotFound();
  const native = await tx.financeSaleOrder.findFirst({ where: { ...commerceTenant(scope), id: order.orderId } });
  if (!native || native.draftCanceledAt) throw commerceNotFound();
  const mapping = await resolveLifecycleMethod(tx, scope, channelId, "shipping", input.methodRef);
  if (!mapping) throw new DomainError("COMMERCE_ORDER_SHIPPING_UNMAPPED", 409);
  await assertModuleEnabled(tx, scope, "sales");
  const draft = salesOrderDraftSnapshot.safeParse(native.draftSnapshot).data;
  const released = releasedOrderSnapshot.safeParse(native.releaseSnapshot).data;
  const snapshot = draft ?? released;
  if (!snapshot || snapshot.currency !== input.currency) throw new DomainError("COMMERCE_SHIPPING_CONTEXT_REQUIRED", 409);
  const profile = await tx.salesCustomerProfile.findFirst({ where: { ...commerceTenant(scope), id: snapshot.customerId, active: true } });
  if (!profile) throw commerceNotFound();
  const country = input.destination?.countryCode ??
    (typeof draft?.terms?.shippingAddress === "object" ? draft.terms.shippingAddress?.countryCode : draft?.address.countryCode) ??
    released?.destination.country;
  if (!country) throw new DomainError("COMMERCE_SHIPPING_CONTEXT_REQUIRED", 409);
  const destination = { country, kind: "delivery" as const };
  const businessType = profile.defaultBusinessType ?? "B2B";
  const taxContext = await automaticDocumentTaxContext(tx, scope, destination, businessType, mapping.targetId);
  const lines = await resolveDocumentTaxes(tx, scope, { taxContext, partnerId: profile.partnerId, businessType, destination }, snapshot.lines.map(line => ({ articleId: line.articleId, itemId: line.itemId, taxBasisPoints: line.taxBasisPoints })));
  const charge = await resolveOrderShippingCharge(tx, scope, { methodId: mapping.targetId, taxContext, lines, currency: snapshot.currency });
  const totals = charge ? displaySalesShippingCharge(snapshot.currency, charge) : { net: "0", tax: "0", gross: "0" };
  return lifecycleQuote.parse({ methodId: mapping.targetId, methodVersion: mapping.targetVersion,
    mappingRevision: mapping.version, currency: snapshot.currency, net: totals.net, tax: totals.tax, gross: totals.gross,
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  });
}

export async function lifecycleStatus(tx: DbTx, scope: Scope, channelId: string, receiptId: string) {
  const { event, receipt, record } = await lifecycleRecord(tx, scope, channelId, receiptId);
  const tenant = commerceTenant(scope);
  const [linkedReceipt] = await tx.$queryRaw<{ result: unknown }[]>`
    SELECT receipt.result FROM "CommerceLifecycleEvent" event
    JOIN "CommerceInboxReceipt" receipt ON receipt.id = event."receiptId"
    WHERE (event."workspaceId",event."projectId",event."channelId",event."objectRef") =
      (${tenant.workspaceId}::uuid,${tenant.projectId}::uuid,${channelId}::uuid,${event.objectRef}::uuid)
    AND event.sequence <= ${event.sequence} AND receipt.state = 'applied'
    ORDER BY event.sequence DESC LIMIT 1
  `;
  const result = resultLinks.safeParse(linkedReceipt?.result).data;
  let nativeStatus: string | null = null;
  let returns: z.infer<typeof lifecycleReported>["returns"];
  if (event.kind === "return" && result?.returnIds) {
    await assertModuleEnabled(tx, scope, "logistics");
    const cases = await tx.financeReturnCase.findMany({ where: { ...tenant, id: { in: result.returnIds } } });
    returns = await Promise.all(cases.map(async row => {
      const [received, disposed, replacements] = await Promise.all([
        tx.logisticsReturnReceiptLine.aggregate({ where: { ...tenant, returnCaseId: row.id }, _sum: { quantity: true } }),
        tx.logisticsReturnDispositionLine.aggregate({ where: { ...tenant, returnCaseId: row.id }, _sum: { quantity: true } }),
        tx.logisticsReturnReplacement.count({ where: { ...tenant, returnCaseId: row.id } }),
      ]);
      return { returnRef: row.id, state: row.state, receivedAt: row.receivedAt?.toISOString() ?? null,
        received: received._sum.quantity ?? 0, disposed: disposed._sum.quantity ?? 0, replacements };
    }));
  } else if (result?.nativeRef && (event.kind === "payment" || event.kind === "refund" || event.kind === "fee")) {
    await assertModuleEnabled(tx, scope, "finance");
    if (event.kind === "fee") {
      const linked = await tx.financeJournalEntry.findFirst({ where: { ...tenant, id: result.nativeRef } });
      nativeStatus = linked ? linked.reversedById ? "reversed" : "posted" : null;
    } else if (result.advance) {
      const linked = await tx.financeAdvanceReceipt.findFirst({ where: { ...tenant, id: result.nativeRef } });
      nativeStatus = linked ? "advance_recorded" : null;
    } else {
      const linked = await tx.financePayment.findFirst({ where: { ...tenant, id: result.nativeRef } });
      nativeStatus = linked ? linked.voidedAt ? "reversed" : "posted" : null;
    }
  } else if (event.kind === "cancellation" && result) nativeStatus = "cancelled";
  return lifecycleReported.parse({
    receipt: lifecycleView(event, receipt), occurredAt: record.input.occurredAt, nativeStatus, returns,
    ...(record.kind === "payment" && { paymentMethodRef: record.input.methodRef }),
    ...(record.kind === "fee" && { fee: {
      type: record.input.feeType, effect: record.input.effect, originalRef: record.input.originalRef,
      tax: record.input.tax, gross: record.input.gross, netPayout: record.input.netPayout,
    } }),
    ...(record.kind === "refund" && { refund: { paymentRef: record.input.paymentRef, returnRef: record.input.returnRef } }),
    ...(record.kind === "method" && { method: { kind: record.input.method, name: record.input.name, available: record.input.available } }),
    reportedStatus: "status" in record.input ? record.input.status : null,
    amount: "amount" in record.input ? record.input.amount : null,
    currency: "currency" in record.input ? record.input.currency : null,
    settlementRef: "settlementRef" in record.input ? record.input.settlementRef ?? null : null,
  });
}
