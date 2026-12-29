import { inReservationAutomation } from "../../platform/tenancy/reservation-automation.ts";
import { Prisma, scoped, withSavepoint, type DbTx } from "../../../../../packages/db/src/index.ts";
import { normalizeSalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { publishEvent } from "../../platform/events/events.ts";
import { publishErpWorkflowPrerequisite } from "../../platform/events/erp-workflow-events.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { notifyMembers } from "../../platform/notifications/members.ts";
import { resolveRecipients } from "../../platform/signals/deliver.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { activeSalesShipmentPreparation } from "../logistics/contract.ts";
import { reservationReceiptKeys, reservationStockPositions } from "../inventory/contract.ts";
import { activeReservationBindings, bindingTotal, flagUnclearBindings, type Binding } from "./reservation-bindings.ts";
import { reservationAuthority, reservationFacts, reservationOrder } from "./reservation-evidence.ts";
import { HOUR, reservationScope, reservationSettings } from "./reservation-policy.ts";
import { orderReviewHoldReasons } from "./order-review-access.ts";
import { activeOrderPickLock } from "./pick-lock.ts";
import { queueReleasedStock, type ReservationMovement } from "./released-stock.ts";
import { bookOrderReservations, orderView, planOrderReservation } from "./service.ts";
import { WRITE } from "./permissions.ts";
import { z } from "zod";

export const SALES_RESERVATION_EXPIRED = "sales.reservation_expired.v1";
export const RESERVATION_EXPIRY_ACTOR = "worker";
const BATCH = 25;
const RESERVATION_TIME_BUDGET = 5_000;
const BLOCKED_RECHECK = HOUR / 4;

export const reservationExpiryNotifications = {
  sales_reservation_expiring: {
    label: { en: "A stock reservation is nearing expiry", de: "Eine Bestandsreservierung läuft bald ab" },
    emailDefault: false,
  },
};

export async function reservationWorkerEnabled(tx: DbTx, scope: Scope) {
  if (scope.userId !== RESERVATION_EXPIRY_ACTOR || scope.role !== "owner") return false;
  const keys = reservationScope(scope);
  const project = await tx.project.findFirst({
    where: { id: keys.projectId, workspaceId: keys.workspaceId, paused: false, archivedAt: null, kind: "project" },
    select: { id: true },
  });
  return !!project &&
    (await moduleActive(tx, scope, "sales")) &&
    (await moduleActive(tx, scope, "inventory")) &&
    (await reservationSettings(tx, scope)).enabled;
}

function dueConditions(scope: Scope) {
  return { ...reservationScope(scope), status: "active", remaining: { gt: 0 } };
}

async function nextReservationExpiry(tx: DbTx, scope: Scope) {
  if (!(await reservationWorkerEnabled(tx, scope))) return null;
  const next = await tx.salesReservationBinding.findFirst({
    where: { ...dueConditions(scope), nextCheckAt: { not: null } },
    orderBy: [{ nextCheckAt: "asc" }, { id: "asc" }],
    select: { nextCheckAt: true },
  });
  return next?.nextCheckAt ?? null;
}

async function protect(tx: DbTx, scope: Scope, binding: Binding, reason: string, at: Date) {
  await tx.salesReservationBinding.update({
    where: { id: binding.id },
    data: { reason, nextCheckAt: new Date(at.valueOf() + BLOCKED_RECHECK) },
  });
  if (binding.reason !== reason)
    await audit(tx, scope, "sales.reservation.expiry_protected", binding.id, {
      orderId: binding.orderId, lineId: binding.lineId, reason,
    });
}

async function remind(tx: DbTx, scope: Scope, binding: Binding, at: Date) {
  const members = await resolveRecipients(scope, { permission: WRITE }, "sales");
  const project = await tx.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId }, select: { language: true },
  });
  const locale = project?.language === "de" ? "de" : "en";
  await notifyMembers(tx, scope, {
    kind: "sales_reservation_expiring", userIds: members.slice(0, 200),
    title: reservationExpiryNotifications.sales_reservation_expiring.label[locale],
    body: locale === "de" ? "Prüfe die Reservierung im Auftrag." : "Review the reservation in the order.",
    link: `/p/${scope.projectId}/sales/record?kind=order&id=${binding.orderId}`,
    dedupeKey: `sales-reservation:${binding.id}:${binding.version}`,
  }, { inAppOnly: true });
  await tx.salesReservationBinding.update({
    where: { id: binding.id },
    data: { noticeSentAt: at, reason: null, nextCheckAt: binding.expiresAt },
  });
}

async function processBinding(tx: DbTx, scope: Scope, binding: Binding, at: Date) {
  const keys = reservationScope(scope);
  const [header, nativeLine, siblings] = await Promise.all([
    reservationOrder(tx, scope, binding.orderId),
    tx.financeSaleLine.findFirst({
      where: { ...keys, orderId: binding.orderId, id: binding.lineId },
      select: { reservationRevision: true, reserved: true },
    }),
    activeReservationBindings(tx, scope, binding.lineId),
  ]);
  if (!binding.expiresAt || !header || !nativeLine) return;
  if (header.status !== "open" || header.directFulfillment || header.immediateSale || header.noChargeReplacement)
    return protect(tx, scope, binding, "RESERVATION_ORDER_NOT_OPEN", at);
  if (siblings.some((row) => row.nativeRevision !== nativeLine.reservationRevision) ||
    bindingTotal(siblings).gt(nativeLine.reserved))
    return flagUnclearBindings(tx, scope, binding.lineId, at);
  const origin = await reservationAuthority(tx, scope, header);
  if (origin === "external") return protect(tx, scope, binding, "RESERVATION_EXTERNAL_AUTHORITY", at);
  const { facts, customerId } = await reservationFacts(tx, scope, header, origin);
  if (facts.payment !== "unpaid") return protect(tx, scope, binding, `RESERVATION_PAYMENT_${facts.payment?.toUpperCase() ?? "UNKNOWN"}`, at);
  const holds = customerId
    ? await orderReviewHoldReasons(tx, scope, { orderId: header.id, customerId })
    : await tx.salesOrderReviewHold.findMany({
      where: { ...keys, kind: "order", subjectId: header.id, active: true },
      select: { kind: true }, take: 1,
    });
  if (holds.length) return protect(tx, scope, binding, "RESERVATION_ORDER_HOLD", at);
  const order = await orderView(tx, scope, header.id, { includeFollowupDocuments: false });
  const line = order.lines.find(({ id }) => id === binding.lineId);
  if (!line) return protect(tx, scope, binding, "RESERVATION_NATIVE_CHANGED", at);
  if (await activeSalesShipmentPreparation(tx, scope, line.id))
    return protect(tx, scope, binding, "RESERVATION_SHIPMENT_IN_PROGRESS", at);
  const pick = await activeOrderPickLock(tx, scope, order.id);
  const picked = pick?.lines.find(({ lineId }) => lineId === line.id)?.quantity ?? 0;
  const free = Prisma.Decimal.min(binding.remaining, nativeLine.reserved.minus(picked));
  if (free.lte(0)) return protect(tx, scope, binding, "RESERVATION_PICK_IN_PROGRESS", at);
  const change = planOrderReservation(line, normalizeSalesQuantity(free.negated()));
  const itemIds = change.components.map(({ itemId }) => itemId);
  await reservationStockPositions(tx, scope, itemIds, true);
  if (await tx.inventoryCountConflict.findFirst({
    where: { ...keys, itemId: { in: itemIds }, resolvedAt: null }, select: { id: true },
  })) return protect(tx, scope, binding, "RESERVATION_INVENTORY_CONFLICT", at);
  // A tracked position can be released without ambiguity when the entire owned trace is due.
  if (!free.eq(nativeLine.reserved) && await tx.inventoryStockTraceReservation.findFirst({
    where: { ...keys, ownerLineId: line.id, itemId: { in: itemIds } }, select: { itemId: true },
  })) return protect(tx, scope, binding, "RESERVATION_TRACE_SPLIT_REQUIRES_REVIEW", at);
  if (binding.expiresAt > at) {
    if (!binding.noticeSentAt && binding.noticeLeadHours) await remind(tx, scope, binding, at);
    else await tx.salesReservationBinding.update({
      where: { id: binding.id }, data: { nextCheckAt: binding.expiresAt, reason: null },
    });
    return;
  }

  const movements: ReservationMovement[] = [];
  const releaseHash = hash({ binding: binding.id, version: binding.version, quantity: free.toString() });
  await bookOrderReservations(tx, scope, order, [change], {
    prefix: reservationReceiptKeys(`ap04-expiry:${releaseHash}`).prefix,
    requestHash: releaseHash,
    movements,
    expiryBindingId: binding.id,
  });
  const remaining = binding.remaining.minus(free);
  await tx.salesReservationBinding.update({
    where: { id: binding.id },
    data: {
      remaining, expiredQuantity: { increment: free }, reallocationPending: { increment: free },
      // A new release requires new evidence for its own quantity.
      releaseSignalId: null,
      version: { increment: 1 }, nativeRevision: nativeLine.reservationRevision + 1,
      ...(remaining.isZero()
        ? { status: "expired", reason: "RESERVATION_EXPIRED", closedAt: at, nextCheckAt: null }
        : { reason: "RESERVATION_PICK_IN_PROGRESS", nextCheckAt: new Date(at.valueOf() + BLOCKED_RECHECK) }),
    },
  });
  await tx.salesReservationBinding.updateMany({
    where: { ...keys, lineId: line.id, status: "active", id: { not: binding.id } },
    data: { nativeRevision: nativeLine.reservationRevision + 1 },
  });
  await audit(tx, scope, "sales.reservation.expired", binding.id, {
    orderId: order.id, lineId: line.id, quantity: free.toString(), remaining: remaining.toString(),
    policyId: binding.policyId, scheduledAt: binding.expiresAt.toISOString(), movementIds: movements.map(({ id }) => id),
  });
  await queueReleasedStock(tx, scope, order.id, "expiry", movements);
  await publishEvent(tx, scope, {
    type: SALES_RESERVATION_EXPIRED,
    subject: { type: "sales.order", id: order.id },
    origin: "sales", actor: { kind: "system", id: scope.userId },
    data: { orderId: order.id, lineId: line.id, bindingId: binding.id, state: "expired" },
  });
  await publishErpWorkflowPrerequisite(tx, scope, order.id, "stock");
}

export async function expireNativeSalesReservations(scope: Scope, at = new Date()) {
  const ids = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    if (!(await reservationWorkerEnabled(tx, scope))) return [];
    return tx.salesReservationBinding.findMany({
      where: { ...dueConditions(scope), nextCheckAt: { lte: at } },
      orderBy: [{ nextCheckAt: "asc" }, { id: "asc" }],
      select: { id: true }, take: BATCH,
    });
  });
  const until = performance.now() + RESERVATION_TIME_BUDGET;
  for (const { id } of ids) {
    if (performance.now() > until) break;
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      if (!(await reservationWorkerEnabled(tx, scope))) return;
      const binding = await tx.salesReservationBinding.findFirst({
        where: { ...dueConditions(scope), id, nextCheckAt: { lte: at } },
      });
      if (!binding) return;
      await withSavepoint(tx, () => inReservationAutomation(tx, scope, "expiry", () => processBinding(tx, scope, binding, at)), async (error) => {
        if (error instanceof DomainError && [403, 404, 409, 422].includes(error.status))
          return protect(tx, scope, binding, error.code, at);
        if (error instanceof z.ZodError)
          return protect(tx, scope, binding, "RESERVATION_EVIDENCE_UNAVAILABLE", at);
        throw error;
      });
    });
  }
  return scoped(scope.workspaceId, scope.projectId, (tx) => nextReservationExpiry(tx, scope));
}

export const nativeReservationExpiryTask = {
  name: "sales-native-reservation-expiry",
  nextDueAt: nextReservationExpiry,
  async run(scope: Scope) {
    return { wakeAt: (await expireNativeSalesReservations(scope)) ?? undefined };
  },
};
