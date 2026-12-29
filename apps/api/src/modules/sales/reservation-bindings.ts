import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { normalizeSalesQuantity, type SalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  reservationBindingView,
  reservationLifecycleActionInput,
  reservationPolicyDefinition,
  type ReservationBindingView,
} from "../../../../../packages/schemas/src/sales-reservation-lifecycle.ts";
import { publishErpWorkflowPrerequisite } from "../../platform/events/erp-workflow-events.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireRunningProject } from "../erp-workflows/definitions.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import { reservationAuthority, reservationFacts, reservationOrder } from "./reservation-evidence.ts";
import {
  checkAt, expiryFromPolicy, reservationScope, reservationSettings, selectReservationPolicy, wakeReservationScheduler,
} from "./reservation-policy.ts";

export function activeReservationBindings(tx: DbTx, scope: Scope, lineId: string) {
  return tx.salesReservationBinding.findMany({
    where: { ...reservationScope(scope), lineId, status: "active" },
    orderBy: [{ reservedAt: "asc" }, { id: "asc" }],
  });
}
export type Binding = Awaited<ReturnType<typeof activeReservationBindings>>[number];

export function bindingTotal(bindings: Binding[]) {
  return bindings.reduce((sum, row) => sum.plus(row.remaining), new Prisma.Decimal(0));
}

function visibleBinding(binding: Binding, policy?: { definition: unknown; revision: number }): ReservationBindingView {
  return reservationBindingView.parse({
    id: binding.id,
    lineId: binding.lineId,
    quantity: normalizeSalesQuantity(binding.remaining),
    expiredQuantity: normalizeSalesQuantity(binding.expiredQuantity),
    reservedAt: binding.reservedAt.toISOString(),
    expiresAt: binding.expiresAt?.toISOString() ?? null,
    status: binding.status,
    reason: binding.reason,
    rule: policy ? { name: reservationPolicyDefinition.parse(policy.definition).name, revision: policy.revision } : null,
    waitingForSignal: binding.reallocationPending.gt(0) && !binding.releaseSignalId,
    version: binding.version,
  });
}

export async function visibleReservationBindings(tx: DbTx, scope: Scope, orderId: string) {
  const keys = reservationScope(scope);
  const rows = await tx.salesReservationBinding.findMany({
    where: { ...keys, orderId },
    orderBy: [{ status: "asc" }, { reservedAt: "desc" }, { id: "desc" }],
    take: 500,
  });
  const ids = [...new Set(rows.flatMap(({ policyId }) => policyId ? [policyId] : []))];
  const policies = new Map((await tx.salesReservationPolicy.findMany({
    where: { ...keys, id: { in: ids } },
  })).map((row) => [row.id, row]));
  return rows.map((row) => visibleBinding(row, row.policyId ? policies.get(row.policyId) : undefined));
}

export async function flagUnclearBindings(tx: DbTx, scope: Scope, lineId: string, at: Date) {
  await tx.salesReservationBinding.updateMany({
    where: { ...reservationScope(scope), lineId, status: "active" },
    data: { status: "clarification", reason: "RESERVATION_NATIVE_CHANGED", closedAt: at,
      nextCheckAt: null, version: { increment: 1 } },
  });
  await audit(tx, scope, "sales.reservation.clarification", lineId, { reason: "RESERVATION_NATIVE_CHANGED" });
}

/** Update only lifecycle attribution after the owning Sales writer has booked the native quantity. */
export async function recordReservationBooking(
  tx: DbTx,
  scope: Scope,
  input: { orderId: string; lineId: string; previous: SalesQuantity; delta: SalesQuantity;
    movements: string[]; consumed?: boolean; automaticAllocation?: boolean },
  at = new Date(),
) {
  const amount = new Prisma.Decimal(input.delta);
  if (amount.isZero()) return;
  const keys = reservationScope(scope);
  const [settings, bindings] = await Promise.all([
    reservationSettings(tx, scope),
    activeReservationBindings(tx, scope, input.lineId),
  ]);
  if (!settings.row && !bindings.length) return;
  const current = await tx.financeSaleLine.findFirst({
    where: { ...keys, orderId: input.orderId, id: input.lineId },
    select: { reservationRevision: true, reserved: true },
  });
  const before = new Prisma.Decimal(input.previous);
  const managed = bindingTotal(bindings);
  if (!current || !current.reserved.eq(before.plus(amount)) || managed.gt(before) ||
    bindings.some((row) => row.nativeRevision !== current.reservationRevision - 1)) {
    if (bindings.length) await flagUnclearBindings(tx, scope, input.lineId, at);
    return;
  }
  const nativeRevision = current.reservationRevision;
  if (amount.isNegative()) {
    // Fulfillment takes earlier allocations first, while target reductions take later allocations first.
    const deliveredLegacyFirst = input.consumed ? before.minus(managed) : new Prisma.Decimal(0);
    let remaining = Prisma.Decimal.max(0, amount.abs().minus(deliveredLegacyFirst));
    for (const binding of input.consumed ? bindings : bindings.reverse()) {
      const removed = Prisma.Decimal.min(remaining, binding.remaining);
      const left = binding.remaining.minus(removed);
      remaining = remaining.minus(removed);
      await tx.salesReservationBinding.update({
        where: { id: binding.id },
        data: { nativeRevision, remaining: left,
          ...(removed.gt(0) && { version: { increment: 1 } }),
          ...(left.isZero() && { status: "spent", nextCheckAt: null, closedAt: at,
            reason: input.consumed ? "RESERVATION_DELIVERED" : "RESERVATION_NATIVE_RELEASE" }) },
      });
    }
    return;
  }
  if (bindings.length) await tx.salesReservationBinding.updateMany({
    where: { ...keys, lineId: input.lineId, status: "active" }, data: { nativeRevision },
  });
  const pending = await tx.salesReservationBinding.findMany({
    where: { ...keys, lineId: input.lineId, reallocationPending: { gt: 0 },
      ...(input.automaticAllocation && { releaseSignalId: { not: null } }) },
    orderBy: [{ reservedAt: "asc" }, { id: "asc" }],
  });
  let rebound = amount;
  for (const row of pending) {
    if (rebound.isZero()) break;
    const matched = Prisma.Decimal.min(rebound, row.reallocationPending);
    await tx.salesReservationBinding.update({
      where: { id: row.id },
      data: { reallocationPending: { decrement: matched }, version: { increment: 1 } },
    });
    rebound = rebound.minus(matched);
  }
  const order = await reservationOrder(tx, scope, input.orderId);
  if (!order || order.status !== "open" || order.directFulfillment || order.immediateSale ||
    order.noChargeReplacement || !input.movements.length) return;
  const origin = await reservationAuthority(tx, scope, order);
  if (origin === "external") return;

  let rule: Awaited<ReturnType<typeof selectReservationPolicy>>;
  try {
    const { facts } = await reservationFacts(tx, scope, order, origin);
    rule = await selectReservationPolicy(tx, scope, facts);
  } catch (error) {
    if (!(error instanceof z.ZodError) &&
      !(error instanceof DomainError && [403, 404, 409, 422].includes(error.status))) throw error;
  }
  const expiresAt = expiryFromPolicy(rule, at);
  const noticeLeadHours = rule?.definition.noticeLeadHours ?? null;
  const nextCheckAt = checkAt(expiresAt, noticeLeadHours, at);
  const row = await tx.salesReservationBinding.create({
    data: {
      ...keys, id: randomUUID(), orderId: order.id, lineId: input.lineId,
      policyId: rule?.id, remaining: amount, reservedAt: at, expiresAt, noticeLeadHours, nextCheckAt,
      movementIds: input.movements, nativeRevision, status: "active",
    },
  });
  await audit(tx, scope, "sales.reservation.bound", row.id, {
    orderId: order.id, lineId: row.lineId, quantity: row.remaining.toString(), ruleId: rule?.ruleId ?? null,
    ruleRevision: rule?.revision ?? null, expiresAt: expiresAt?.toISOString() ?? null, movementIds: row.movementIds,
  });
  if (settings.enabled && nextCheckAt) await wakeReservationScheduler(tx, scope, nextCheckAt);
}

export async function changeReservationLifecycle(
  tx: DbTx, scope: Scope, orderId: string, bindingId: string, raw: unknown, at = new Date(),
) {
  await requireModule(tx, scope);
  await requireRunningProject(tx, scope);
  authorize(scope, WRITE);
  await reservationStockPositions(tx, scope, [], true);
  const input = reservationLifecycleActionInput.parse(raw);
  const keys = reservationScope(scope);
  const requestHash = hash({ actorId: scope.userId, orderId, bindingId, ...input });
  const binding = await tx.salesReservationBinding.findFirst({
    where: { ...keys, id: bindingId, orderId },
  });
  if (!binding) throw new DomainError("NOT_FOUND", 404);
  const prior = await tx.salesReservationAction.findFirst({ where: { ...keys, requestId: input.requestId } });
  if (prior) {
    if (prior.requestHash !== requestHash) throw new DomainError("RETRY_CONFLICT", 409);
    return reservationBindingView.parse(prior.result);
  }
  if (binding.version !== input.version) throw new DomainError("RESERVATION_LIFECYCLE_CHANGED", 409);
  const order = await reservationOrder(tx, scope, orderId);
  if (!order || order.status !== "open" || await reservationAuthority(tx, scope, order) === "external")
    throw new DomainError("RESERVATION_LIFECYCLE_UNAVAILABLE", 409);
  const attrs: Prisma.SalesReservationBindingUpdateInput = { version: { increment: 1 } };
  if (input.action === "deadline") {
    const line = await tx.financeSaleLine.findFirst({
      where: { ...keys, id: binding.lineId }, select: { reservationRevision: true },
    });
    if (binding.status !== "active" || line?.reservationRevision !== binding.nativeRevision)
      throw new DomainError("RESERVATION_LIFECYCLE_UNAVAILABLE", 409);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt <= at) throw new DomainError("RESERVATION_DEADLINE_IN_PAST", 409);
    if (expiresAt && binding.expiresAt && expiresAt < binding.expiresAt && !input.confirmShorter)
      throw new DomainError("RESERVATION_CONFIRM_SHORTER", 409);
    const nextCheckAt = checkAt(expiresAt, binding.noticeLeadHours, at);
    Object.assign(attrs, { expiresAt, nextCheckAt, noticeSentAt: null, reason: null });
    if (nextCheckAt && (await reservationSettings(tx, scope)).enabled)
      await wakeReservationScheduler(tx, scope, nextCheckAt);
  } else {
    if (!["expired", "active"].includes(binding.status) || !binding.reallocationPending.gt(0))
      throw new DomainError("RESERVATION_LIFECYCLE_UNAVAILABLE", 409);
    attrs.releaseSignalId = input.requestId;
    attrs.reallocationPending = 0;
  }
  const row = await tx.salesReservationBinding.update({ where: { id: bindingId }, data: attrs });
  const policy = row.policyId ? await tx.salesReservationPolicy.findFirst({ where: { ...keys, id: row.policyId } }) : null;
  const result = visibleBinding(row, policy ?? undefined);
  await tx.salesReservationAction.create({ data: {
    ...keys, id: randomUUID(), bindingId, requestId: input.requestId, requestHash, result: json(result),
  } });
  await audit(tx, scope, input.action === "deadline" ? "sales.reservation.deadline_changed" : "sales.reservation.reallocation_authorized", bindingId, {
    orderId, lineId: row.lineId, reason: input.reason, requestId: input.requestId,
    before: binding.expiresAt?.toISOString() ?? null, after: result.expiresAt,
  });
  if (input.action === "reallocate") await publishErpWorkflowPrerequisite(tx, scope, orderId, "stock");
  return result;
}

/** Sales quantity per reservation, with access to the exact native Inventory position. */
export async function stockPositionReservationLifecycle(tx: DbTx, scope: Scope, itemId: string) {
  const keys = reservationScope(scope);
  const stock = await reservationStockPositions(tx, scope, [itemId]);
  if (!stock.positions.some(({ id }) => id === itemId))
    throw new DomainError("NOT_FOUND", 404);
  const matches = await tx.$queryRaw<{ id: string; unit: string | null }[]>`
    SELECT binding.id, line."unitSnapshot"->>'unitCode' AS unit
    FROM "SalesReservationBinding" binding
    JOIN "FinanceSaleLine" line ON (line."workspaceId", line."projectId", line.id) =
      (binding."workspaceId", binding."projectId", binding."lineId")
    WHERE binding."workspaceId" = ${keys.workspaceId}::uuid AND binding."projectId" = ${keys.projectId}::uuid
      AND EXISTS (
        SELECT 1 FROM "FinanceStockMovement" movement
        WHERE movement."workspaceId" = binding."workspaceId" AND movement."projectId" = binding."projectId"
          AND movement."itemId" = ${itemId}::uuid AND movement.id = ANY(binding."movementIds")
      )
    ORDER BY binding."reservedAt" DESC, binding.id DESC LIMIT 100
  `;
  const bindings = new Map((await tx.salesReservationBinding.findMany({
    where: { ...keys, id: { in: matches.map(({ id }) => id) } },
  })).map((row) => [row.id, row]));
  const policies = new Map((await tx.salesReservationPolicy.findMany({
    where: { ...keys, id: { in: [...bindings.values()].flatMap(({ policyId }) => policyId ? [policyId] : []) } },
  })).map((row) => [row.id, row]));
  return { items: matches.flatMap(({ id, unit }) => {
    const row = bindings.get(id);
    if (!row) return [];
    const view = visibleBinding(row, row.policyId ? policies.get(row.policyId) : undefined);
    return [{ ...view, reason: view.reason?.startsWith("RESERVATION_PAYMENT_")
      ? "RESERVATION_PROTECTED" : view.reason, orderId: row.orderId, unit }];
  }) };
}

export async function reservationSummaries(tx: DbTx, scope: Scope, orderIds: string[]) {
  const keys = reservationScope(scope);
  const rows = orderIds.length ? await tx.$queryRaw<{
    orderId: string; nextExpiry: Date | null; expired: boolean; protected: boolean;
  }[]>`
    SELECT "orderId", min("expiresAt") FILTER (WHERE status = 'active') AS "nextExpiry",
      bool_or("reallocationPending" > 0) AS expired,
      bool_or(status = 'clarification' OR (status = 'active' AND reason IS NOT NULL)) AS protected
    FROM "SalesReservationBinding"
    WHERE "workspaceId" = ${keys.workspaceId}::uuid AND "projectId" = ${keys.projectId}::uuid
      AND "orderId" = ANY(${orderIds}::uuid[])
    GROUP BY "orderId"
  ` : [];
  return new Map(rows.map(({ orderId, nextExpiry, expired, protected: guarded }) =>
    [orderId, { nextExpiry: nextExpiry?.toISOString() ?? null, expired, protected: guarded }]));
}
