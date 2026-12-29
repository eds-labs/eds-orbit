import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids, json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { compareSalesQuantities, salesQuantityDecimal, subtractSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceOrderImport } from "../../../../../packages/schemas/src/commerce-orders.ts";
import { lifecycleDecision, type LifecycleDecision, type LifecycleRecord } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { parseAmount } from "../finance/contract.ts";
import { createPositionReturn, readReturnContext } from "../logistics/contract.ts";
import { approveOrderRevision, cancelCommerceDraft, orderView, previewOrderRevision } from "../sales/contract.ts";
import { commerceTenant } from "./contract.ts";
import { lifecycleOrder, lifecycleRecord, lifecycleView } from "./lifecycle-inbox.ts";
import { assertLifecycleAccess } from "./lifecycle-methods.ts";
import { lifecycleShipmentsForOrder, orderParcels } from "./lifecycle-projections.ts";
import { commerceNotFound } from "./records.ts";

type RecordRow = Awaited<ReturnType<typeof lifecycleRecord>>;
type OrderLink = NonNullable<Awaited<ReturnType<typeof lifecycleOrder>>>;
const conflict = (code: string) => new DomainError(code, 409);
const receiptResult = z.object({ nativeRef: z.uuid().optional(), advance: z.boolean().optional(), returnIds: z.array(z.uuid()).optional() });

async function ownedInvoices(tx: DbTx, scope: Scope, orderId: string) {
  const tenant = commerceTenant(scope);
  const related = await tx.salesDeliverySource.findMany({ where: { ...tenant, orderId }, select: { deliveryId: true } });
  const deliveries = await tx.financeDelivery.findMany({
    where: { ...tenant, OR: [{ orderId }, { id: { in: related.map(row => row.deliveryId) } }] }, select: { id: true },
  });
  const combined = await tx.salesDeliverySource.findMany({
    where: { ...tenant, deliveryId: { in: deliveries.map(row => row.id) }, orderId: { not: orderId } },
    select: { deliveryId: true },
  });
  const shared = new Set(combined.map(row => row.deliveryId));
  return tx.financeIssuedInvoice.findMany({
    where: { ...tenant, deliveryId: { in: deliveries.filter(row => !shared.has(row.id)).map(row => row.id) } },
    select: { id: true, invoiceId: true },
  });
}

async function confirmPayment(
  tx: DbTx, scope: Scope, order: OrderLink, input: Extract<LifecycleRecord, { kind: "payment" }>["input"], nativeRef: string,
) {
  if (!order.orderId) throw conflict("COMMERCE_NATIVE_ORDER_PENDING");
  if (input.status !== "paid") throw conflict("COMMERCE_PAYMENT_CONFIRMATION_UNAVAILABLE");
  const tenant = commerceTenant(scope);
  const amount = parseAmount(input.amount, input.currency);
  const advance = await tx.financeAdvanceReceipt.findFirst({ where: { ...tenant, id: nativeRef, grossMicros: amount } });
  if (advance && await tx.salesAdvanceRequest.findFirst({ where: { ...tenant, id: advance.originRequestId, orderId: order.orderId, currency: input.currency } }))
    return { nativeRef, advance: true };
  const invoices = await ownedInvoices(tx, scope, order.orderId);
  const payment = await tx.financePayment.findFirst({ where: {
    ...tenant, id: nativeRef, direction: "incoming", currency: input.currency, amountMicros: amount,
    entryId: { not: null }, voidedAt: null,
  } });
  if (!payment) throw conflict("COMMERCE_PAYMENT_NATIVE_MISMATCH");
  const allocations = await tx.financePaymentAllocation.findMany({ where: { ...tenant, paymentId: payment.id } });
  const owned = new Set(invoices.flatMap(row => row.invoiceId ? [row.invoiceId] : []));
  if (!allocations.length || allocations.some(row => !owned.has(row.invoiceId)))
    throw conflict("COMMERCE_PAYMENT_NATIVE_MISMATCH");
  return { nativeRef };
}

async function confirmRefund(
  tx: DbTx, scope: Scope, order: OrderLink, input: Extract<LifecycleRecord, { kind: "refund" }>["input"], intentId: string,
) {
  if (!order.orderId || input.status !== "refunded") throw conflict("COMMERCE_REFUND_CONFIRMATION_UNAVAILABLE");
  const tenant = commerceTenant(scope);
  const intent = await tx.financeRefundIntent.findFirst({ where: {
    ...tenant, id: intentId, status: "executed", currency: input.currency, amountMicros: parseAmount(input.amount, input.currency),
  } });
  const invoices = await ownedInvoices(tx, scope, order.orderId);
  const correction = intent && await tx.salesInvoiceCorrection.findFirst({ where: {
    ...tenant, customerCreditInvoiceId: intent.creditInvoiceId, originalInvoiceId: { in: invoices.map(row => row.id) },
  } });
  const reportedPayment = await tx.commerceLifecycleEvent.findFirst({ where: {
    ...tenant, channelId: order.channelId, orderRef: order.id, kind: "payment", externalRef: input.paymentRef,
  }, select: { id: true } });
  if (!intent?.paymentId || !correction || !reportedPayment) throw conflict("COMMERCE_REFUND_NATIVE_MISMATCH");
  if (input.returnRef && !await tx.commerceLifecycleEvent.findFirst({ where: {
    ...tenant, channelId: order.channelId, orderRef: order.id, objectRef: input.returnRef, kind: "return",
  } })) throw commerceNotFound();
  return { nativeRef: intent.paymentId };
}

async function confirmFee(
  tx: DbTx, scope: Scope, channelId: string, input: Extract<LifecycleRecord, { kind: "fee" }>["input"], nativeRef: string,
) {
  const tenant = commerceTenant(scope);
  const posted = await tx.financeJournalEntry.findFirst({
    where: { ...tenant, id: nativeRef, status: "posted", reversedById: null },
  });
  if (!posted) throw conflict("COMMERCE_FEE_NATIVE_MISMATCH");
  if (input.effect === "reversal") {
    const original = await tx.commerceLifecycleEvent.findFirst({
      where: { ...tenant, channelId, kind: "fee", externalRef: input.originalRef },
      orderBy: { sequence: "desc" },
    });
    const effect = original && await tx.commerceLifecycleEffect.findFirst({ where: { ...tenant, receiptId: original.receiptId } });
    if (!effect?.nativeRef || posted.reversalOfId !== effect.nativeRef) throw conflict("COMMERCE_FEE_NATIVE_MISMATCH");
  } else if (posted.reversalOfId) throw conflict("COMMERCE_FEE_NATIVE_MISMATCH");
  const amount = parseAmount(input.amount, input.currency);
  const lines = await tx.financeJournalLine.findMany({ where: {
    ...tenant, entryId: posted.id, currency: input.currency,
    side: input.effect === "reversal" ? "credit" : "debit", amountMicros: amount,
  }, select: { accountId: true } });
  const account = await tx.financeAccount.findFirst({ where: { ...tenant, id: { in: lines.map(row => row.accountId) }, type: "expense" } });
  if (!account) throw conflict("COMMERCE_FEE_NATIVE_MISMATCH");
  return { nativeRef };
}

/** Before Sales owns the stock, the original channel ledger must already prove the net reduction. */
async function requireReconciledClaim(
  tx: DbTx, scope: Scope, order: OrderLink,
  request: Extract<LifecycleRecord, { kind: "cancellation" }>["input"],
) {
  if (order.inventoryAuthority !== "channel_claim" || order.handoffAt) return;
  await assertLifecycleAccess(tx, scope, "inventory", "read");
  const where = { ...commerceTenant(scope), channelId: order.channelId };
  const reports = await tx.inventoryChannelStockReceipt.findMany({
    where: { ...where, kind: "consumption", evidence: { path: ["externalOrderId"], equals: order.externalOrderId } },
    select: { allocationId: true, evidence: true },
  });
  const allocations = await tx.inventoryChannelAllocation.findMany({
    where: { ...where, id: { in: reports.map(row => row.allocationId) } }, select: { pendingReconciliation: true },
  });
  if (allocations.some(row => row.pendingReconciliation))
    throw conflict("COMMERCE_STOCK_RECONCILIATION_REQUIRED");
  const net = new Map<string, number>();
  for (const row of reports) {
    const proof = z.object({ externalLineId: z.string(), quantity: z.int().positive(), cancelOfRef: z.string().optional() }).parse(row.evidence);
    net.set(proof.externalLineId, (net.get(proof.externalLineId) ?? 0) + (proof.cancelOfRef ? -proof.quantity : proof.quantity));
  }
  if (!request.lines) {
    if ([...net.values()].some(quantity => quantity !== 0)) throw conflict("COMMERCE_STOCK_RECONCILIATION_REQUIRED");
    return;
  }
  const reductions = new Map(request.lines.map(row => [row.externalLineId, row.quantity]));
  const source = await tx.commerceInboxReceipt.findFirst({ where: { ...where, id: order.currentReceiptId } });
  const imported = commerceOrderImport.safeParse(source?.payload).data;
  if (!imported) throw conflict("COMMERCE_NATIVE_ORDER_PENDING");
  for (const line of imported.lines) {
    const reduction = reductions.get(line.externalLineId);
    if (!reduction) continue;
    const remaining = subtractSalesQuantities(line.quantity, reduction);
    if (compareSalesQuantities(remaining, net.get(line.externalLineId) ?? 0) !== 0)
      throw conflict("COMMERCE_STOCK_RECONCILIATION_REQUIRED");
  }
}

async function confirmCancellation(
  tx: DbTx, scope: Scope, order: OrderLink,
  input: Extract<LifecycleRecord, { kind: "cancellation" }>["input"], decision: LifecycleDecision, effectId: string,
) {
  await requireReconciledClaim(tx, scope, order, input);
  const where = commerceTenant(scope);
  const native = order.orderId && await tx.financeSaleOrder.findFirst({ where: { ...where, id: order.orderId } });
  if (!native) {
    if (input.lines) throw conflict("COMMERCE_NATIVE_ORDER_PENDING");
    await tx.commerceInboxReceipt.updateMany({
      where: { ...where, id: order.currentReceiptId, state: { in: ["accepted", "needs_review", "failed"] } },
      data: { state: "failed", errorCode: "COMMERCE_ORDER_CANCELLED", revision: { increment: 1 } },
    });
    return { draftCancellation: true };
  }
  if (native.version !== decision.expectedOrderVersion) throw conflict("ORDER_VERSION_CONFLICT");
  const links = await tx.commerceOrderLineLink.findMany({ where: { ...where, importId: order.id } });
  const sources = new Map(links.map(line => [line.externalLineId, line.draftLineId]));
  const requested = input.lines?.map(line => {
    const id = sources.get(line.externalLineId);
    if (!id) throw conflict("COMMERCE_CANCELLATION_POSITION");
    return { lineId: id, quantity: line.quantity };
  });
  if (native.status === "draft") {
    await cancelCommerceDraft(tx, scope, native.id, native.version, decision.reason, requested);
    return { draftCancellation: true };
  }
  const current = await orderView(tx, scope, native.id, { includeFollowupDocuments: false });
  if (!requested && current.lines.some(line => compareSalesQuantities(line.delivered, 0) > 0 ||
      compareSalesQuantities(line.performed, 0) > 0))
    throw conflict("COMMERCE_CANCELLATION_DELIVERED_REQUIRES_RETURN");
  const allowed = new Map(current.lines.filter(line => line.sourceDraftLineId)
    .map(line => [line.sourceDraftLineId!, line]));
  const lines = requested ? requested.map(line => {
    const match = allowed.get(line.lineId);
    if (!match) throw conflict("COMMERCE_CANCELLATION_POSITION");
    return { lineId: match.id, quantity: line.quantity };
  }) : current.lines.filter(line => compareSalesQuantities(line.outstanding, 0) > 0)
    .map(line => ({ lineId: line.id, quantity: salesQuantityDecimal(line.outstanding) }));
  if (!lines.length) throw conflict("COMMERCE_CANCELLATION_NO_OPEN_QUANTITY");
  const amendment = { kind: "cancellation", expectedVersion: native.version, reason: decision.reason, lines };
  const preview = await previewOrderRevision(tx, scope, native.id, amendment);
  const saved = await approveOrderRevision(tx, scope, native.id, {
    ...amendment, externalKey: effectId, approvalHash: preview.approvalHash, confirmed: true,
  });
  return { nativeRef: saved.id };
}

async function confirmReturn(
  tx: DbTx, scope: Scope, order: OrderLink,
  input: Extract<LifecycleRecord, { kind: "return" }>["input"], decision: LifecycleDecision, effectId: string,
) {
  if (input.status !== "requested" && input.status !== "in_transit") throw conflict("COMMERCE_RETURN_CONFIRMATION_UNAVAILABLE");
  if (!decision.returnTransport) throw conflict("COMMERCE_RETURN_TRANSPORT_REQUIRED");
  const outbound = await lifecycleShipmentsForOrder(tx, scope, order.channelId, order.id);
  const shipped = new Set(outbound.items.filter(row => row.state === "shipped" || row.state === "delivered").map(row => row.parcelRef));
  const { parcels } = await orderParcels(tx, scope, order.channelId, order.id);
  const groups = new Map<string, { lineId: string; quantity: number; reason: string; handling: typeof input.handling }[]>();
  for (const line of input.lines) {
    const candidates = parcels.filter(parcel => shipped.has(parcel.id) &&
      (!line.shipmentRef || line.shipmentRef === parcel.id) && parcel.positions.some(row => row.externalLineId === line.externalLineId));
    if (candidates.length !== 1) throw conflict("COMMERCE_RETURN_SHIPMENT_AMBIGUOUS");
    const parcel = candidates[0]!;
    const position = parcel.positions.find(row => row.externalLineId === line.externalLineId)!;
    const quantity = Number(line.quantity);
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > position.quantity)
      throw conflict("COMMERCE_RETURN_QUANTITY");
    const group = groups.get(parcel.id) ?? [];
    group.push({ lineId: position.lineId, quantity, reason: input.reason, handling: input.handling });
    groups.set(parcel.id, group);
  }
  const returnIds: string[] = [];
  for (const [originShipmentId, lines] of groups) {
    await readReturnContext(tx, scope, originShipmentId);
    const saved = await createPositionReturn(tx, scope, {
      originShipmentId, lines, externalKey: `co-${effectId}-${originShipmentId}`,
      reason: input.reason, customerMessage: decision.reason,
      labelMode: "manual", returnTransport: decision.returnTransport,
    });
    returnIds.push(saved.id);
  }
  return { returnIds };
}

async function confirmEffect(tx: DbTx, scope: Scope, channelId: string, row: RecordRow, input: LifecycleDecision, effectId: string) {
  const { event, record } = row;
  const order = event.orderRef && await lifecycleOrder(tx, scope, channelId, event.orderRef);
  if (record.kind === "fee" && input.nativeRef)
    return confirmFee(tx, scope, channelId, record.input, input.nativeRef);
  if (!order) throw conflict("COMMERCE_NATIVE_ORDER_PENDING");
  if (record.kind === "cancellation") return confirmCancellation(tx, scope, order, record.input, input, effectId);
  if (record.kind === "return") return confirmReturn(tx, scope, order, record.input, input, effectId);
  if (record.kind === "payment" && input.nativeRef) return confirmPayment(tx, scope, order, record.input, input.nativeRef);
  if (record.kind === "refund" && input.nativeRef) return confirmRefund(tx, scope, order, record.input, input.nativeRef);
  throw conflict("COMMERCE_NATIVE_REFERENCE_REQUIRED");
}

export async function decideLifecycle(tx: DbTx, scope: Scope, channelId: string, receiptId: string, raw: unknown) {
  const input = lifecycleDecision.parse(raw);
  const row = await lifecycleRecord(tx, scope, channelId, receiptId);
  const { event, receipt } = row;
  const owners: Record<string, string> = { cancellation: "sales", return: "logistics", payment: "finance", refund: "finance", fee: "finance" };
  const operation = owners[event.kind];
  if (!operation) throw conflict("COMMERCE_METHOD_APPROVAL_REQUIRED");
  await assertLifecycleAccess(tx, scope, operation, "write");
  const decisionHash = hash(input);
  const previous = z.object({ decisionHash: z.string() }).safeParse(receipt.result).data;
  if (previous?.decisionHash === decisionHash) return lifecycleView(event, receipt);
  if (receipt.revision !== input.expectedVersion || !["accepted", "needs_review"].includes(receipt.state))
    throw conflict("STALE_VERSION");
  const scopeFields = commerceTenant(scope);
  const channel = await tx.commerceChannel.findFirst({ where: { ...scopeFields, id: channelId, status: "active",
    account: { status: "active", installation: { status: "active" } } }, select: { accountId: true } });
  if (!channel) throw commerceNotFound();
  const authorityKey = hash([channel.accountId, event.kind, event.kind === "return" || event.kind === "cancellation" ? channelId : null, event.externalRef]);
  let result: (z.infer<typeof receiptResult> & { draftCancellation?: boolean }) | undefined;
  if (input.outcome === "confirm") {
    const existing = await tx.commerceLifecycleEffect.findFirst({ where: {
      ...scopeFields, kind: { in: [event.kind, ...(event.kind === "cancellation" ? ["draft_cancellation"] : [])] }, authorityKey,
    } });
    if (existing) throw conflict("COMMERCE_LIFECYCLE_EFFECT_EXISTS");
    const identity = ids(scope);
    result = await confirmEffect(tx, scope, channelId, row, input, identity.id);
    const kind = result.draftCancellation ? "draft_cancellation" : event.kind;
    if (result.nativeRef && await tx.commerceLifecycleEffect.findFirst({
      where: { ...scopeFields, kind, nativeRef: result.nativeRef },
    })) throw conflict("COMMERCE_LIFECYCLE_EFFECT_EXISTS");
    await tx.commerceLifecycleEffect.create({ data: {
      ...identity, channelId, receiptId, kind, authorityKey, nativeRef: result.nativeRef,
    } });
  }
  const saved = await tx.commerceInboxReceipt.update({ where: { id: receiptId }, data: {
    state: input.outcome === "confirm" ? "applied" : "rejected", revision: { increment: 1 }, errorCode: null,
    result: json({ ...result, decisionHash }),
  } });
  await audit(tx, scope, "commerce.lifecycle.decided", receiptId, { channelId, kind: event.kind, outcome: input.outcome, reason: input.reason });
  return lifecycleView(event, saved);
}
