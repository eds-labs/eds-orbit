import { isAgreementFreight } from "./freight-agreement.ts";
import { z } from "zod";
import {
  scoped,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDeliveryPreviewInput,
  type SalesDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  salesDeliveryFollowupRetry,
  salesDeliveryFollowupView,
  type SalesDeliveryFollowup,
} from "../../../../../packages/schemas/src/sales-delivery-followup.ts";
import { publishEvent } from "../../platform/events/events.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, data, DomainError } from "../../shared.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import {
  normalizeDeliveryPreview,
  prepareDeliveryPlan,
  readDeliveryAssistant,
} from "./delivery-assistant.ts";
import { requireModule } from "./gate.ts";
import { readOrderSource } from "./operations-context.ts";
import { orderShippingChargeLineId } from "./order-shipping-charge.ts";
import { WRITE } from "./permissions.ts";
import { orderView } from "./service.ts";
import { physicalLine } from "./set-fulfilment.ts";

export const SALES_DELIVERY_FOLLOWUP_EVENT =
  "sales.order.released_for_delivery.v1";
export const SALES_DELIVERY_FOLLOWUP_QUEUE = "sales_delivery_followup";
const ruleVersion = 1;
const maxAttempt = 2_147_483_647;
const stale = "SALES_DELIVERY_FOLLOWUP_SOURCE_CHANGED";
const disabled = "SALES_DELIVERY_FOLLOWUP_DISABLED";
const paused = "SALES_DELIVERY_FOLLOWUP_PROJECT_PAUSED";
const revoked = "SALES_DELIVERY_FOLLOWUP_ACTOR_UNAVAILABLE";
const stockUnavailable = "DELIVERY_STOCK_UNAVAILABLE";
const outcomeUnknown = "JOB_OUTCOME_UNKNOWN";
const terminalFailure = "SALES_DELIVERY_FOLLOWUP_JOB_FAILED";
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const enabled = () => loadConfig().ORBIT_SALES_DELIVERY_FOLLOWUP === "true";
type Order = Awaited<ReturnType<typeof orderView>>;
type StoredFollowup = Prisma.SalesDeliveryFollowupGetPayload<object>;
const positive = (quantity: Parameters<typeof compareSalesQuantities>[0]) =>
  compareSalesQuantities(quantity, 0) > 0;

const jobEnvelope = z.object({
  topic: z.literal(SALES_DELIVERY_FOLLOWUP_QUEUE),
  resourceId: z.uuid(),
  eventId: z.uuid(),
  actorId: z.string().min(1),
  attempt: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/)
    .transform(Number)
    .pipe(z.int().max(maxAttempt)),
});
type JobEnvelope = z.output<typeof jobEnvelope>;
const liveClaim = z.object({
  status: z.literal("running"),
  attempts: z.int().positive(),
  worker: z.string().min(1),
  leaseUntil: z.iso.datetime(),
});

async function findFollowup(tx: DbTx, s: Scope, orderId: string) {
  return tx.salesDeliveryFollowup.findFirst({
    where: { ...tenant(s), orderId },
  });
}

const releaseSource = z.object({
  businessType: z.literal("B2B"),
  saveAndRelease: z.object({ requestId: z.uuid() }).optional(),
  amounts: z.object({ shipping: z.object({}).optional() }).optional(),
});

async function unfulfilledOrder(
  tx: DbTx,
  s: Scope,
  orderId: string,
  reservedOnRelease?: boolean,
) {
  if (reservedOnRelease === undefined) {
    const { snapshot } = await readOrderSource(tx, s, orderId);
    reservedOnRelease = Boolean(releaseSource.safeParse(snapshot).data?.saveAndRelease);
  }
  const touched = await tx.financeSaleLine.findFirst({
    where: {
      ...tenant(s),
      orderId,
      OR: [
        ...(!reservedOnRelease ? [{ reserved: { gt: 0 } }] : []),
        { delivered: { gt: 0 } },
        { performed: { gt: 0 } },
        { canceled: { gt: 0 } },
      ],
    },
    select: { id: true },
  });
  if (touched) return false;
  return !(await tx.salesAdvanceRequest.findFirst({
    where: { ...tenant(s), orderId },
    select: { id: true },
  }));
}

async function eligibleSource(tx: DbTx, s: Scope, order: Order) {
  if (
    order.status !== "open" ||
    order.processProfile?.kind !== "b2b" ||
    order.destination?.kind !== "delivery" ||
    order.directFulfillment ||
    order.immediateSale ||
    order.noChargeReplacement
  )
    return false;
  const { snapshot } = await readOrderSource(tx, s, order.id);
  const source = releaseSource.safeParse(snapshot);
  if (!source.success) return false;

  // A native release can carry a separate charge with no warehouse effect.
  const freightLineId = source.data.saveAndRelease && source.data.amounts?.shipping
    ? orderShippingChargeLineId(order.id)
    : null;
  const outstanding = order.lines.filter((line) =>
    positive(line.outstanding) && !isAgreementFreight(order, line) &&
    (!freightLineId || line.sourceDraftLineId !== freightLineId),
  );
  return Boolean(outstanding.length) &&
    outstanding.every(physicalLine) &&
    await unfulfilledOrder(tx, s, order.id, Boolean(source.data.saveAndRelease));
}

async function enqueueAttempt(
  tx: DbTx,
  actor: Scope,
  row: Pick<StoredFollowup, "id" | "eventId">,
  attempt: number,
) {
  return enqueue(
    tx,
    actor,
    SALES_DELIVERY_FOLLOWUP_QUEUE,
    row.id,
    `sales-delivery-followup:${row.eventId}:${attempt}`,
    new Date(),
    { eventId: row.eventId, attempt: String(attempt) },
  );
}

/** Called by explicit native release writers within their project-locked transaction. */
export async function queueSalesDeliveryFollowup(
  tx: DbTx,
  s: Scope,
  order: Order,
) {
  if (
    !enabled() ||
    s.userId === "worker" ||
    !(await eligibleSource(tx, s, order))
  )
    return;
  if (await findFollowup(tx, s, order.id)) return;
  const eventId = await publishEvent(tx, s, {
    type: SALES_DELIVERY_FOLLOWUP_EVENT,
    subject: { type: "sales.order", id: order.id },
    actor: { kind: "user", id: s.userId },
    origin: "sales",
    data: { orderVersion: order.version, ruleVersion },
  });
  if (!eventId) throw new Error("SALES_DELIVERY_FOLLOWUP_EVENT_NOT_PUBLISHED");
  const row = await tx.salesDeliveryFollowup.create({
    data: {
      ...ids(s),
      orderId: order.id,
      orderVersion: order.version,
      ruleVersion,
      eventId,
      actorId: s.userId,
      status: "queued",
    },
  });
  const job = await enqueueAttempt(tx, s, row, row.attempt);
  await tx.salesDeliveryFollowup.update({
    where: { id: row.id },
    data: { jobId: job.id },
  });
  await audit(tx, s, "sales.delivery_followup.queued", order.id, {
    eventId,
    ruleVersion,
    orderVersion: order.version,
    attempt: row.attempt,
  });
}

async function initiatingActor(tx: DbTx, scope: Scope, actorId: string) {
  if (!enabled()) throw new DomainError(disabled, 409);
  const project = await tx.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId },
    select: { paused: true },
  });
  if (!project || project.paused) throw new DomainError(paused, 409);
  const current = await actorScope(scope.workspaceId, scope.projectId, actorId);
  if (!current) throw new DomainError(revoked, 403);
  let actor: Scope;
  try {
    actor = moduleScope(current, "sales");
    authorize(actor, WRITE, revoked);
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      throw new DomainError(revoked, 403);
    throw error;
  }
  await requireModule(tx, actor);
  // The AP08.12 preview uses explicit Inventory WRITE access for native stock positions.
  await reservationStockPositions(tx, actor, [], true);
  return actor;
}

async function currentSource(
  tx: DbTx,
  scope: Scope,
  row: StoredFollowup,
  orderVersion: number,
) {
  if (row.ruleVersion !== ruleVersion || orderVersion !== row.orderVersion)
    throw new DomainError(stale, 409);
  const order = await orderView(tx, scope, row.orderId);
  if (
    order.version !== row.orderVersion ||
    !(await eligibleSource(tx, scope, order))
  )
    throw new DomainError(stale, 409);
  return order;
}

async function findJobState(tx: DbTx, scope: Scope, row: StoredFollowup) {
  if (!row.jobId) return undefined;
  const job = await tx.entity.findFirst({
    where: { ...tenant(scope), kind: "jobs", id: row.jobId },
  });
  if (!job) return undefined;
  const state = data(job);
  const envelope = jobEnvelope.safeParse(state);
  if (!envelope.success || !matchesAttempt(row, envelope.data))
    return undefined;
  return state;
}

async function hasCurrentClaim(
  tx: DbTx,
  scope: Scope,
  row: StoredFollowup,
  job: Record<string, unknown>,
) {
  const claimed = liveClaim.safeParse(job);
  if (!claimed.success || Date.parse(claimed.data.leaseUntil) <= Date.now())
    return false;
  const current = liveClaim.safeParse(await findJobState(tx, scope, row));
  return (
    current.success &&
    current.data.attempts === claimed.data.attempts &&
    current.data.worker === claimed.data.worker &&
    current.data.leaseUntil === claimed.data.leaseUntil
  );
}

function matchesAttempt(row: StoredFollowup, job: JobEnvelope) {
  return (
    row.id === job.resourceId &&
    row.eventId === job.eventId &&
    row.actorId === job.actorId &&
    row.attempt === job.attempt
  );
}

async function currentOutcome(
  tx: DbTx,
  scope: Scope,
  row: StoredFollowup,
): Promise<Pick<SalesDeliveryFollowup, "status" | "errorCode" | "draft">> {
  if (row.status === "prepared")
    return {
      status: "prepared",
      draft: salesDeliveryPreviewInput.parse(row.draft),
    };
  if (
    row.status === "stale" ||
    row.status === "retryable" ||
    row.status === "blocked"
  )
    return { status: row.status, errorCode: row.errorCode ?? undefined };
  if (!enabled()) return { status: "blocked", errorCode: disabled };
  const job = await findJobState(tx, scope, row);
  if (!job || job.error === outcomeUnknown)
    return { status: "unknown", errorCode: outcomeUnknown };
  if (["blocked_dependency", "failed", "canceled"].includes(job.status))
    return { status: "retryable", errorCode: terminalFailure };
  if (["queued", "running", "retry_scheduled"].includes(job.status))
    return { status: "queued" };
  return { status: "unknown", errorCode: outcomeUnknown };
}

function isRetryableStatus(status: SalesDeliveryFollowup["status"]) {
  return status === "retryable" || status === "blocked" || status === "unknown";
}

async function projectView(
  tx: DbTx,
  scope: Scope,
  row: StoredFollowup,
  orderVersion: number,
) {
  let outcome: Awaited<ReturnType<typeof currentOutcome>>;
  if (
    row.ruleVersion !== ruleVersion ||
    row.orderVersion !== orderVersion ||
    !(await unfulfilledOrder(tx, scope, row.orderId))
  ) {
    outcome = { status: "stale", errorCode: stale };
  } else {
    outcome = await currentOutcome(tx, scope, row);
  }
  if (outcome.draft) {
    try {
      await reservationStockPositions(tx, scope, [], true);
    } catch (error) {
      if (
        !(error instanceof DomainError) ||
        ![403, 404, 409].includes(error.status)
      )
        throw error;
      outcome = { status: "prepared" };
    }
  }
  let canRetry = false;
  if (
    row.actorId === scope.userId &&
    row.attempt < maxAttempt &&
    isRetryableStatus(outcome.status)
  ) {
    try {
      await initiatingActor(tx, scope, row.actorId);
      await currentSource(tx, scope, row, orderVersion);
      canRetry = true;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
  return salesDeliveryFollowupView.parse({
    id: row.id,
    eventId: row.eventId,
    orderVersion: row.orderVersion,
    ruleVersion: row.ruleVersion,
    attempt: row.attempt,
    ...outcome,
    canRetry,
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function readSalesDeliveryFollowup(
  tx: DbTx,
  s: Scope,
  orderId: string,
  orderVersion: number,
) {
  const row = await findFollowup(tx, s, orderId);
  return row ? projectView(tx, s, row, orderVersion) : undefined;
}

export async function retrySalesDeliveryFollowup(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  const { expectedAttempt } = salesDeliveryFollowupRetry.parse(raw);
  const row = await findFollowup(tx, s, orderId);
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.actorId !== s.userId)
    throw new DomainError("SALES_DELIVERY_FOLLOWUP_RETRY_OWNER_REQUIRED", 403);
  const actor = await initiatingActor(tx, s, row.actorId);
  const order = await orderView(tx, actor, orderId);
  if (expectedAttempt === row.attempt - 1)
    return projectView(tx, actor, row, order.version);
  if (expectedAttempt !== row.attempt || row.attempt >= maxAttempt)
    throw new DomainError("SALES_DELIVERY_FOLLOWUP_RETRY_CONFLICT", 409);
  await currentSource(tx, actor, row, order.version);
  const { status } = await currentOutcome(tx, actor, row);
  if (!isRetryableStatus(status))
    throw new DomainError("SALES_DELIVERY_FOLLOWUP_NOT_RETRYABLE", 409);
  const attempt = row.attempt + 1;
  const job = await enqueueAttempt(tx, actor, row, attempt);
  const next = await tx.salesDeliveryFollowup.update({
    where: { id: row.id },
    data: { jobId: job.id, attempt, status: "queued", errorCode: null },
  });
  await audit(tx, actor, "sales.delivery_followup.retried", orderId, {
    eventId: row.eventId,
    ruleVersion: row.ruleVersion,
    orderVersion: row.orderVersion,
    attempt,
  });
  return projectView(tx, actor, next, order.version);
}

async function runningAttempt(tx: DbTx, scope: Scope, input: JobEnvelope) {
  const row = await tx.salesDeliveryFollowup.findFirst({
    where: { ...tenant(scope), id: input.resourceId },
  });
  return row && matchesAttempt(row, input) ? row : null;
}

async function saveOutcome(
  tx: DbTx,
  scope: Scope,
  row: StoredFollowup,
  outcome:
    | { status: "prepared"; draft: SalesDeliveryPreviewInput }
    | { status: "stale" | "retryable" | "blocked"; errorCode: string },
) {
  await tx.salesDeliveryFollowup.update({
    where: { id: row.id },
    data: {
      status: outcome.status,
      ...(outcome.status === "prepared"
        ? { draft: json(outcome.draft), errorCode: null }
        : { errorCode: outcome.errorCode }),
    },
  });
  await audit(
    tx,
    scope,
    `sales.delivery_followup.${outcome.status}`,
    row.orderId,
    {
      eventId: row.eventId,
      ruleVersion: row.ruleVersion,
      orderVersion: row.orderVersion,
      attempt: row.attempt,
      ...("errorCode" in outcome && { errorCode: outcome.errorCode }),
    },
  );
}

async function markBlocked(
  tx: DbTx,
  scope: Scope,
  job: Record<string, unknown>,
  errorCode: string,
) {
  if (!enabled()) return;
  const input = jobEnvelope.safeParse(job);
  if (!input.success) return;
  const row = await runningAttempt(tx, scope, input.data);
  if (row?.status === "queued")
    await saveOutcome(tx, scope, row, { status: "blocked", errorCode });
}

export const salesDeliveryFollowupJob: JobDef = {
  queueClass: SALES_DELIVERY_FOLLOWUP_QUEUE,
  finalizeOnlyCurrentClaim: true,
  reportRetryExceptions: false,
  async handler({ scope, job, jobId }) {
    const input = jobEnvelope.safeParse(job);
    if (!input.success)
      return {
        status: "blocked_dependency",
        errorCode: "SALES_DELIVERY_FOLLOWUP_JOB_INVALID",
      };
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const row = await runningAttempt(tx, scope, input.data);
      if (!row || row.jobId !== jobId) return;
      if (row.status !== "queued")
        return row.status === "prepared"
          ? undefined
          : { status: "blocked_dependency", errorCode: row.errorCode };
      if (!(await hasCurrentClaim(tx, scope, row, job))) return;
      let actor: Scope;
      let draft: SalesDeliveryPreviewInput;
      try {
        if (row.ruleVersion !== ruleVersion) throw new DomainError(stale, 409);
        actor = await initiatingActor(tx, scope, row.actorId);
        await currentSource(tx, actor, row, row.orderVersion);
        const overview = await readDeliveryAssistant(tx, actor, row.orderId);
        const lines = overview.lines
          .filter((line) => line.physical && positive(line.recommended))
          .map(({ lineId, recommended }) => ({
            lineId,
            quantity: recommended,
          }));
        if (!lines.length) throw new DomainError(stockUnavailable, 409);
        draft = normalizeDeliveryPreview(
          salesDeliveryPreviewInput.parse({
            destination: overview.destination,
            deliveredOn: overview.deliveredOn,
            lines,
          }),
        );
        await prepareDeliveryPlan(tx, actor, row.orderId, draft);
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          ![403, 404, 409, 422].includes(error.status)
        )
          throw error;
        await saveOutcome(tx, scope, row, {
          status:
            error.code === stale
              ? "stale"
              : error.code === stockUnavailable
                ? "retryable"
                : "blocked",
          errorCode: error.code,
        });
        return { status: "blocked_dependency", errorCode: error.code };
      }
      await saveOutcome(tx, actor, row, { status: "prepared", draft });
    });
  },
  onBlockedByPause: (tx, job, scope) => markBlocked(tx, scope, job, paused),
  onBlockedByModule: (tx, job, scope) =>
    markBlocked(tx, scope, job, "SALES_DELIVERY_FOLLOWUP_MODULE_UNAVAILABLE"),
};
