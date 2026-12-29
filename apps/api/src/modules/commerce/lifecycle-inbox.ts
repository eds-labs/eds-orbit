import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { lifecycleInput, lifecycleReceipt, type LifecycleKind, type LifecycleRecord } from "../../../../../packages/schemas/src/commerce-lifecycle.ts";
import type { ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { parseAmount } from "../finance/contract.ts";
import { commerceTenant, type AuthorizedCommerceChannel } from "./contract.ts";
import { commerceNotFound } from "./records.ts";
import { resolveLifecycleMethod } from "./lifecycle-methods.ts";

type Event = Prisma.CommerceLifecycleEventGetPayload<{}>;
type Receipt = Prisma.CommerceInboxReceiptGetPayload<{}>;

export function lifecycleOrder(tx: DbTx, scope: Scope, channelId: string, orderRef: string) {
  return tx.commerceOrderImport.findFirst({
    where: { ...commerceTenant(scope), channelId, id: orderRef },
  });
}

export function lifecycleView(event: Event, receipt: Receipt) {
  return lifecycleReceipt.parse({
    id: receipt.id, objectRef: event.objectRef, orderRef: event.orderRef, externalRef: event.externalRef,
    kind: event.kind, sourceRevision: event.sourceRevision, sequence: event.sequence, version: receipt.revision,
    status: receipt.state, issueCode: receipt.errorCode, acceptedAt: receipt.acceptedAt.toISOString(),
  });
}

export async function lifecycleRecord(tx: DbTx, scope: Scope, channelId: string, receiptId: string) {
  const tenant = commerceTenant(scope);
  const event = await tx.commerceLifecycleEvent.findFirst({ where: { ...tenant, channelId, receiptId } });
  const receipt = event && await tx.commerceInboxReceipt.findFirst({ where: { ...tenant, channelId, id: receiptId } });
  if (!event || !receipt) throw commerceNotFound();
  const kind = event.kind as LifecycleKind;
  return { event, receipt, record: { kind, input: lifecycleInput[kind].parse(receipt.payload) } as LifecycleRecord };
}

async function intakeIssue(tx: DbTx, scope: Scope, channelId: string, record: LifecycleRecord, hasNativeOrder: boolean) {
  if (record.kind === "method") return "COMMERCE_METHOD_APPROVAL_REQUIRED";
  if (record.kind === "payment" && record.input.methodRef &&
      !await resolveLifecycleMethod(tx, scope, channelId, "payment", record.input.methodRef))
    return "COMMERCE_ORDER_PAYMENT_UNMAPPED";
  if ("orderRef" in record.input && record.input.orderRef && !hasNativeOrder && record.kind !== "cancellation")
    return "COMMERCE_NATIVE_ORDER_PENDING";
  return null;
}

export async function acceptLifecycle(
  tx: DbTx, principal: ApiPrincipal, access: AuthorizedCommerceChannel, record: LifecycleRecord,
) {
  const { kind, input } = record;
  const scope = principal.scope;
  const channelId = access.channel.id;
  const tenant = commerceTenant(scope);
  const orderRef = "orderRef" in input ? input.orderRef : undefined;
  const order = orderRef && await lifecycleOrder(tx, scope, channelId, orderRef);
  if (orderRef && (!order || order.accountId !== access.channel.accountId)) throw commerceNotFound();
  if (Date.parse(input.occurredAt) > Date.now() + 300_000) throw new DomainError("COMMERCE_EVENT_TIME_INVALID", 422);
  if ("amount" in input && parseAmount(input.amount, input.currency) <= 0n)
    throw new DomainError("COMMERCE_EVENT_AMOUNT_INVALID", 422);
  if (kind === "fee") for (const value of [record.input.gross, record.input.tax, record.input.netPayout])
    if (value !== undefined) parseAmount(value, record.input.currency);

  const businessKey = hash([record.kind === "method" ? record.input.method : null, input.externalRef]);
  const where = { ...tenant, channelId, kind, businessKey };
  const duplicate = await tx.commerceLifecycleEvent.findFirst({
    where: { ...where, OR: [{ sourceRevision: input.sourceRevision }, { sequence: input.sequence }] },
  });
  const payloadHash = hash(input);
  if (duplicate) {
    const replay = await lifecycleRecord(tx, scope, channelId, duplicate.receiptId);
    if (duplicate.sequence !== input.sequence || duplicate.sourceRevision !== input.sourceRevision || replay.receipt.payloadHash !== payloadHash)
      throw new DomainError("COMMERCE_LIFECYCLE_CONFLICT", 409);
    return lifecycleView(duplicate, replay.receipt);
  }
  const last = await tx.commerceLifecycleEvent.findFirst({ where, orderBy: { sequence: "desc" } });
  if (last && input.sequence <= last.sequence) throw new DomainError("COMMERCE_LIFECYCLE_STALE", 409);
  if (input.sequence !== (last?.sequence ?? 0) + 1) throw new DomainError("COMMERCE_LIFECYCLE_SEQUENCE_GAP", 409);
  if (last && last.orderRef !== (orderRef ?? null)) throw new DomainError("COMMERCE_LIFECYCLE_CONFLICT", 409);
  if (last) {
    const { record: previous } = await lifecycleRecord(tx, scope, channelId, last.receiptId);
    if (Date.parse(input.occurredAt) < Date.parse(previous.input.occurredAt))
      throw new DomainError("COMMERCE_LIFECYCLE_STALE", 409);
  }
  const code = await intakeIssue(tx, scope, channelId, record, Boolean(order && order.orderId));
  if (last) await tx.commerceInboxReceipt.updateMany({
    where: { ...tenant, channelId, id: last.receiptId, state: { in: ["accepted", "needs_review"] } },
    data: { state: "superseded", revision: { increment: 1 } },
  });
  const receipt = await tx.commerceInboxReceipt.create({ data: {
    ...tenant, channelId, keyId: principal.keyId, installationId: access.installation.id,
    kind: `lifecycle-${kind}`, requestRef: hash([channelId, businessKey, input.sourceRevision]),
    payloadHash, payload: input, state: code ? "needs_review" : "accepted", errorCode: code,
  } });
  const event = await tx.commerceLifecycleEvent.create({ data: {
    ...ids(scope), ...where, orderRef, objectRef: last?.objectRef ?? ids(scope).id,
    receiptId: receipt.id, externalRef: input.externalRef, sequence: input.sequence, sourceRevision: input.sourceRevision,
  } });
  await audit(tx, scope, "commerce.lifecycle.received", receipt.id, { kind, channelId, sequence: input.sequence, orderRef });
  return lifecycleView(event, receipt);
}

export async function retryLifecycle(tx: DbTx, scope: Scope, channelId: string, receiptId: string, expectedVersion: number, kind?: LifecycleKind) {
  const { receipt, event, record } = await lifecycleRecord(tx, scope, channelId, receiptId);
  if (kind && event.kind !== kind) throw commerceNotFound();
  if (receipt.revision !== expectedVersion || receipt.state !== "needs_review")
    throw new DomainError("STALE_VERSION", 409);
  const order = event.orderRef && await lifecycleOrder(tx, scope, channelId, event.orderRef);
  const code = await intakeIssue(tx, scope, channelId, record, Boolean(order && order.orderId));
  if (code === receipt.errorCode) return lifecycleView(event, receipt);
  const saved = await tx.commerceInboxReceipt.update({ where: { id: receipt.id }, data: {
    state: code ? "needs_review" : "accepted", errorCode: code, revision: { increment: 1 },
  } });
  await audit(tx, scope, "commerce.lifecycle.rechecked", receipt.id, { channelId, kind: event.kind });
  return lifecycleView(event, saved);
}

export async function draftCancellationFence(tx: DbTx, scope: Scope, channelId: string, orderRef: string) {
  const tenant = commerceTenant(scope);
  return Boolean(await tx.$queryRaw<{ blocked: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "CommerceLifecycleEvent" e
      JOIN "CommerceLifecycleEffect" f ON (f."workspaceId",f."projectId",f."receiptId") = (e."workspaceId",e."projectId",e."receiptId")
      WHERE (e."workspaceId",e."projectId",e."channelId",e."orderRef") =
        (${tenant.workspaceId}::uuid,${tenant.projectId}::uuid,${channelId}::uuid,${orderRef}::uuid)
      AND f.kind = 'draft_cancellation'
    ) AS blocked
  `.then(rows => rows[0]?.blocked));
}
