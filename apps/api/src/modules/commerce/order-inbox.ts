import { draftCancellationFence } from "./lifecycle-inbox.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceOrderIssue, commerceOrderPolicy, commerceOrderReceipt, commerceOrderStatus,
  type CommerceOrderImport,
} from "../../../../../packages/schemas/src/commerce-orders.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { commerceNotFound } from "./records.ts";

export const commerceOrderJobClass = "commerce_order_import";
export const commerceOrderReceiptKind = "order_import";
export function orderImportEnabled() {
  const config = loadConfig();
  return config.ORBIT_COMMERCE_ORDER_IMPORT === "true" && config.ORBIT_SALES_ORDER_REVIEW === "true";
}
const status = commerceOrderReceipt.shape.status;
type Order = Prisma.CommerceOrderImportGetPayload<{}>;
type Receipt = Prisma.CommerceInboxReceiptGetPayload<{}>;

export async function orderPolicy(tx: DbTx, scope: Scope, channelId: string) {
  const row = await tx.commerceOrderPolicy.findFirst({ where: { ...commerceTenant(scope), channelId } });
  return { version: row?.version ?? 0, policy: commerceOrderPolicy.parse(row?.policy ?? {}) };
}

export async function orderReceipt(tx: DbTx, scope: Scope, channelId: string, receiptId: string) {
  const tenant = commerceTenant(scope);
  const receipt = await tx.commerceInboxReceipt.findFirst({ where: { ...tenant, channelId, id: receiptId, kind: commerceOrderReceiptKind } });
  const revision = receipt && await tx.commerceOrderImportRevision.findFirst({ where: { ...tenant, receiptId } });
  const order = revision && await tx.commerceOrderImport.findFirst({ where: { ...tenant, channelId, id: revision.importId } });
  if (!receipt || !revision || !order) throw commerceNotFound();
  return { order, receipt, revision };
}

export async function receiptView(tx: DbTx, scope: Scope, channelId: string, id: string) {
  const { order, receipt, revision } = await orderReceipt(tx, scope, channelId, id);
  const issues = commerceOrderIssue.array().safeParse(receipt.result).data ?? [];
  return commerceOrderReceipt.parse({
    id, orderRef: order.id, sourceRevision: revision.sourceRevision, sequence: revision.sequence,
    version: receipt.revision, acceptedAt: receipt.acceptedAt.toISOString(), status: status.parse(receipt.state),
    orderId: order.orderId, reviewId: order.reviewId, issues: receipt.errorCode ? [...issues, { code: receipt.errorCode }] : issues,
  });
}

export async function orderStatus(tx: DbTx, scope: Scope, channelId: string, orderRef: string) {
  const tenant = commerceTenant(scope);
  const row = await tx.commerceOrderImport.findFirst({ where: { ...tenant, channelId, id: orderRef } });
  if (!row) throw commerceNotFound();
  const nativeOrder = row.orderId && await tx.financeSaleOrder.findFirst({ where: { ...tenant, id: row.orderId }, select: { status: true } });
  const links = await tx.commerceOrderLineLink.findMany({ where: { ...tenant, importId: row.id }, orderBy: { externalLineId: "asc" } });
  const nativeLines = row.orderId ? await tx.financeSaleLine.findMany({
    where: { ...tenant, orderId: row.orderId },
    select: { id: true, sourceDraftLineId: true },
  }) : [];
  const byDraft = new Map(nativeLines.map(line => [line.sourceDraftLineId, line.id]));
  return commerceOrderStatus.parse({
    receipt: await receiptView(tx, scope, channelId, row.currentReceiptId),
    externalOrderNumber: row.externalOrderNumber,
    salesStatus: nativeOrder ? nativeOrder.status : null,
    reservationStatus: row.inventoryAuthority === "orbit" ? "native" : row.handoffAt ? "bound" : "awaiting_handoff",
    lines: links.map(line => ({ externalLineId: line.externalLineId, draftLineId: line.draftLineId, orderLineId: byDraft.get(line.draftLineId) ?? null })),
  });
}

async function queue(tx: DbTx, scope: Scope, receipt: Receipt) {
  await enqueue(tx, scope, commerceOrderJobClass, receipt.id, `commerce-order:${receipt.id}:${receipt.revision}`, undefined, { revision: String(receipt.revision) });
}

async function requeue(tx: DbTx, scope: Scope, receipt: Receipt, keyId: string) {
  const queued = await tx.commerceInboxReceipt.update({ where: { id: receipt.id }, data: {
    keyId, state: "accepted", errorCode: null, result: Prisma.DbNull, revision: { increment: 1 },
  } });
  await queue(tx, scope, queued);
  return queued;
}

async function nativeIsDraft(tx: DbTx, scope: Scope, order: Order) {
  if (!order.orderId) return true;
  return (await tx.financeSaleOrder.findFirst({
    where: { ...commerceTenant(scope), id: order.orderId }, select: { status: true },
  }))?.status === "draft";
}

export async function acceptOrder(tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, input: CommerceOrderImport) {
  const scope = principal.scope;
  const tenant = commerceTenant(principal);
  const channelId = access.channel.id;
  const { policy } = await orderPolicy(tx, scope, channelId);
  if (!policy.enabled) throw commerceNotFound();
  const where = { ...tenant, accountId: access.channel.accountId, channelId, externalOrderId: input.externalOrderId };
  const existing = await tx.commerceOrderImport.findFirst({ where });
  const payloadHash = hash(input);
  const id = existing?.id ?? ids(scope).id;
  if (existing) {
    const cancelled = await draftCancellationFence(tx, scope, channelId, id);
    const duplicate = await tx.commerceOrderImportRevision.findFirst({
      where: { ...tenant, importId: id, OR: [{ sourceRevision: input.sourceRevision }, { sequence: input.sequence }] },
    });
    if (duplicate) {
      const row = await orderReceipt(tx, scope, channelId, duplicate.receiptId);
      if (duplicate.sourceRevision !== input.sourceRevision || duplicate.sequence !== input.sequence || row.receipt.payloadHash !== payloadHash)
        throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
      if (!cancelled && existing.currentReceiptId === duplicate.receiptId && row.receipt.keyId !== principal.keyId &&
          (row.receipt.state === "accepted" || row.receipt.errorCode === "COMMERCE_ORDER_AUTHORITY_UNAVAILABLE"))
        await requeue(tx, scope, row.receipt, principal.keyId);
      return receiptView(tx, scope, channelId, duplicate.receiptId);
    }
    if (cancelled)
      throw new DomainError("COMMERCE_ORDER_CANCELLED", 409);
    const current = await orderReceipt(tx, scope, channelId, existing.currentReceiptId);
    if (input.sequence <= current.revision.sequence) throw new DomainError("COMMERCE_ORDER_STALE_REVISION", 409);
    if (!await nativeIsDraft(tx, scope, existing)) throw new DomainError("COMMERCE_ORDER_ALREADY_RELEASED", 409);
    await tx.commerceInboxReceipt.update({
      where: { id: current.receipt.id }, data: { state: "superseded", revision: { increment: 1 } },
    });
  }
  const receipt = await tx.commerceInboxReceipt.create({ data: {
    ...tenant, channelId, keyId: principal.keyId, installationId: access.installation.id,
    kind: commerceOrderReceiptKind, requestRef: hash([id, input.sourceRevision]), payloadHash, payload: input,
  } });
  if (existing) {
    await tx.commerceOrderImport.update({
      where: { id }, data: { currentReceiptId: receipt.id, externalOrderNumber: input.externalOrderNumber },
    });
  } else {
    await tx.commerceOrderImport.create({ data: {
      ...where, id, externalOrderNumber: input.externalOrderNumber, currentReceiptId: receipt.id, inventoryAuthority: policy.inventoryAuthority,
    } });
  }
  await tx.commerceOrderImportRevision.create({ data: {
    ...tenant, importId: id, receiptId: receipt.id, sourceRevision: input.sourceRevision, sequence: input.sequence,
  } });
  await queue(tx, scope, receipt);
  await audit(tx, scope, "commerce.order_import.accepted", id, { receiptId: receipt.id, channelId, sequence: input.sequence });
  return receiptView(tx, scope, channelId, receipt.id);
}

export async function retryOrder(
  tx: DbTx, scope: Scope, channelId: string, receiptId: string, version: number,
  options: { keyId?: string; replaceDraftVersion?: number } = {},
) {
  const { order, receipt } = await orderReceipt(tx, scope, channelId, receiptId);
  if (await draftCancellationFence(tx, scope, channelId, order.id))
    throw new DomainError("COMMERCE_ORDER_CANCELLED", 409);
  if (receipt.revision !== version || order.currentReceiptId !== receiptId)
    throw new DomainError("STALE_VERSION", 409);
  if (receipt.state === "accepted") return receiptView(tx, scope, channelId, receiptId);
  if (!["failed", "needs_review"].includes(receipt.state) || !await nativeIsDraft(tx, scope, order))
    throw new DomainError("COMMERCE_ORDER_NOT_RETRYABLE", 409);
  if (options.replaceDraftVersion !== undefined) {
    const issues = commerceOrderIssue.array().safeParse(receipt.result).data ?? [];
    const native = order.orderId && await tx.financeSaleOrder.findFirst({ where: {
      ...commerceTenant(scope), id: order.orderId, status: "draft", version: options.replaceDraftVersion,
    }, select: { id: true, version: true } });
    if (options.keyId || !native || !issues.some(issue => issue.code === "COMMERCE_ORDER_NATIVE_DRAFT_CHANGED"))
      throw new DomainError("STALE_VERSION", 409);
    await tx.commerceOrderImport.update({ where: { id: order.id }, data: { draftVersion: native.version } });
    await audit(tx, scope, "commerce.order_import.draft_replacement_confirmed", order.id, {
      receiptId: receipt.id, orderId: native.id, draftVersion: native.version,
    });
  }
  // An operator may repeat the job using the accepted authorization. A live
  // replacement credential must itself submit a replay to replace that key.
  await requeue(tx, scope, receipt, options.keyId ?? receipt.keyId);
  await audit(tx, scope, "commerce.order_import.retried", order.id, { receiptId });
  return receiptView(tx, scope, channelId, receiptId);
}
