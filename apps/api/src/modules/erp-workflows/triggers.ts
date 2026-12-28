import { randomUUID } from "node:crypto";
import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  erpWorkflowConfig,
  erpWorkflowId,
  isErpWorkflowGuided,
  type ErpWorkflowTrigger,
} from "../../../../../packages/schemas/src/erp-workflow.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  ERP_WORKFLOW_PREREQUISITE,
  erpEvents,
  erpWorkflowsEnabled,
  publishErpWorkflowEvent,
  type ErpEventKind,
} from "../../platform/events/erp-workflow-events.ts";
import type { EventSubscription } from "../../platform/events/types.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { DomainError } from "../../platform/shared.ts";
import { tenant, workflowActor } from "./definitions.ts";
import { advanceQueue, createRun, workflowRefs } from "./runs.ts";
import { planGuidedPath } from "./guided.ts";
import {
  matchesConditions,
  resolveWorkflowSubject,
  workflowReady,
} from "./subjects.ts";

const eventKinds = new Map<string, ErpEventKind>(
  Object.entries(erpEvents).map(([kind, event]) => [
    event,
    kind as ErpEventKind,
  ]),
);
const eventEvidence = z.object({
  orderId: erpWorkflowId.optional(),
  orderVersion: z.int().positive().optional(),
  reviewId: erpWorkflowId.optional(),
  deliveryId: erpWorkflowId.optional(),
  parcelId: erpWorkflowId.optional(),
  workflowRunId: erpWorkflowId.optional(),
  deliveryCount: z.int().nonnegative().optional(),
  prerequisite: z.enum(["stock", "pick"]).optional(),
});

const deliveryWaits = {
  shipping: "ERP_WORKFLOW_SHIPPING_PREREQUISITES",
  pick: "ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED",
} as const;
const eventWaits: Partial<Record<ErpEventKind, readonly string[]>> = {
  order_ready: [deliveryWaits.shipping],
  package_packed: [
    "ERP_WORKFLOW_PARCEL_INPUT_REQUIRED",
    "ERP_WORKFLOW_MANUAL_LABEL_REQUIRED",
    "ERP_WORKFLOW_TRACKING_REQUIRED",
  ],
  shipment_confirmed: ["ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED"],
};

async function versionsForTrigger(
  tx: DbTx,
  s: Scope,
  trigger: ErpWorkflowTrigger,
  publishedBy?: Date,
) {
  const definitions = await tx.erpWorkflowDefinition.findMany({
    where: { ...tenant(s), activeVersionId: { not: null } },
    select: { activeVersionId: true },
  });
  return tx.erpWorkflowVersion.findMany({
    where: {
      ...tenant(s),
      id: {
        in: definitions.flatMap(({ activeVersionId }) =>
          activeVersionId ? [activeVersionId] : [],
        ),
      },
      config: { path: ["trigger"], equals: trigger },
      ...(publishedBy && { createdAt: { lte: publishedBy } }),
    },
  });
}

async function projectAvailable(tx: DbTx, s: Scope) {
  const project = await tx.project.findFirst({
    where: { workspaceId: s.workspaceId, id: s.projectId, kind: "project" },
    select: { paused: true },
  });
  return !!project && !project.paused;
}

async function readinessActor(tx: DbTx, s: Scope, actorId: string) {
  try {
    return await workflowActor(tx, s, actorId);
  } catch (error) {
    if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
      throw error;
    return null;
  }
}

export const erpWorkflowSubscriber: EventSubscription = {
  name: "sales.erp_workflow",
  types: [...Object.values(erpEvents), ERP_WORKFLOW_PREREQUISITE],
  enabled: erpWorkflowsEnabled,
  async handler(tx, s, event) {
    if (!erpWorkflowsEnabled() || !(await projectAvailable(tx, s))) return;
    const trigger = eventKinds.get(event.type);
    const evidence = eventEvidence.safeParse(event.data).data;
    if (!evidence) return;
    const prerequisite =
      event.type === ERP_WORKFLOW_PREREQUISITE
        ? evidence.prerequisite
        : undefined;
    const codes: readonly string[] =
      prerequisite === "pick"
        ? [deliveryWaits.pick, deliveryWaits.shipping]
        : prerequisite === "stock"
          ? [deliveryWaits.shipping]
          : trigger
            ? (eventWaits[trigger] ?? [])
            : [];
    if (prerequisite && evidence.orderId) {
      await tx.erpWorkflowReadiness.updateMany({
        where: {
          ...tenant(s),
          orderId: evidence.orderId,
          nextCheckAt: { not: null },
        },
        data: { nextCheckAt: event.createdAt },
      });
    }
    if (evidence.orderId && codes.length) {
      const active = await tx.erpWorkflowDefinition.findMany({
        where: { ...tenant(s), activeVersionId: { not: null } },
        select: { id: true },
      });
      const waiting = await tx.erpWorkflowRun.findMany({
        where: {
          ...tenant(s),
          state: "waiting",
          errorCode: { in: [...codes] },
          refs: { path: ["orderId"], equals: evidence.orderId },
          updatedAt: { lte: event.createdAt },
          definitionId: { in: active.map(({ id }) => id) },
        },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: pageSize,
      });
      for (const run of waiting) {
        if (run.id === evidence.workflowRunId) continue;
        if (
          evidence.deliveryId &&
          workflowRefs(run).deliveryId !== evidence.deliveryId
        )
          continue;
        await advanceQueue(tx, s, run);
      }
    }
    if (!trigger) return;
    const subject = await resolveWorkflowSubject(tx, s, {
      orderId: evidence.orderId,
      reviewId: evidence.reviewId,
      deliveryId: evidence.deliveryId,
      parcelId: evidence.parcelId,
    });
    if (!subject) return;
    if (
      trigger === "order_ready" &&
      (evidence.deliveryCount !== subject.refs.deliveryCount ||
        !subject.refs.orderId)
    )
      return;
    const versions = await versionsForTrigger(tx, s, trigger, event.createdAt);
    const matching = [];
    for (const version of versions) {
      const config = erpWorkflowConfig.parse(version.config);
      if (trigger === "order_ready" && config.conditions.ready === false)
        continue;
      const checkReadiness =
        trigger === "order_ready" || config.conditions.ready !== undefined;
      const actor = checkReadiness
        ? await readinessActor(tx, s, version.actorId)
        : s;
      if (!actor) continue;
      const conditions =
        trigger === "order_ready"
          ? { ...config.conditions, ready: true }
          : config.conditions;
      if (
        await matchesConditions(
          tx,
          actor,
          { ...config, conditions },
          subject.refs,
        )
      ) {
        matching.push({ version, config, actor, priority: config.priority });
      }
    }
    const topPriority = Math.max(...matching.map(({ priority }) => priority));
    const top = matching.filter(({ priority }) => priority === topPriority);
    if (top.length > 1) {
      const candidateVersionIds = top.map(({ version }) => version.id).sort();
      const old = await tx.erpWorkflowConflict.findFirst({
        where: {
          ...tenant(s),
          trigger,
          candidateVersionIds: { equals: candidateVersionIds },
          subjectKey: subject.subjectKey,
        },
        select: { id: true },
      });
      if (!old)
        await tx.erpWorkflowConflict.create({
          data: {
            ...tenant(s),
            id: randomUUID(),
            eventId: event.id,
            subjectKey: subject.subjectKey,
            trigger,
            candidateVersionIds,
          },
        });
      return;
    }
    const [chosen] = top;
    if (!chosen) return;
    const startKey = `event:${trigger}:${subject.subjectKey}`;
    if (evidence.workflowRunId) {
      const origin = await tx.erpWorkflowRun.findFirst({
        where: { ...tenant(s), id: evidence.workflowRunId },
        select: { definitionId: true, trigger: true },
      });
      if (
        origin &&
        origin.definitionId === chosen.version.definitionId &&
        origin.trigger === trigger
      )
        return;
    }
    const guidedPath = isErpWorkflowGuided(chosen.config)
      ? await planGuidedPath(tx, chosen.actor, chosen.config, subject.refs)
      : undefined;
    await createRun(tx, s, {
      ...subject,
      guidedPath,
      startKey,
      version: chosen.version,
      trigger,
      mode: "event",
      sourceEventId: event.id,
      actorId: chosen.version.actorId,
    });
  },
};

const pollInterval = 30_000;
const pageSize = 25;
const terminalOrderStatus = ["cancelled", "canceled", "closed", "delivered"];
const pollableWaits = [
  "ERP_WORKFLOW_SUBJECT_BUSY",
  "ERP_WORKFLOW_NATIVE_ORDER_REVIEW",
  "ERP_WORKFLOW_ORDER_MAPPING_REQUIRED",
  deliveryWaits.pick,
  deliveryWaits.shipping,
  "ERP_WORKFLOW_PARCEL_INPUT_REQUIRED",
  "ERP_WORKFLOW_MANUAL_LABEL_REQUIRED",
  "ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED",
  "ERP_WORKFLOW_INVOICE_MAIL_QUEUED",
  "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
  "ERP_PRINT_ROUTE_REQUIRED",
  "ERP_PRINT_ROUTE_CONFLICT",
  "ERP_PRINT_PRINTER_UNAVAILABLE",
  "ERP_PRINT_FORMAT_UNAVAILABLE",
  "ERP_PRINT_PAPER_UNSUPPORTED",
  "ERP_PRINT_ROUTE_CHANGED",
  "ERP_PRINT_EXECUTION_FAILED",
  "ERP_WORKFLOW_ISSUED_INVOICE_REQUIRED",
  "ERP_WORKFLOW_DELIVERY_REQUIRED",
  "ERP_WORKFLOW_CARRIER_LABEL_REQUIRED",
  "ERP_WORKFLOW_TRACKING_REQUIRED",
];

async function seedReadiness(
  tx: DbTx,
  s: Scope,
  now: Date,
  publishedAt: Date,
  isReady: (orderId: string) => Promise<boolean>,
) {
  const untracked = await tx.$queryRaw<
    { id: string; releasedAt: Date | null }[]
  >`
    SELECT source.id, source."releasedAt" FROM "FinanceSaleOrder" source
    WHERE source."workspaceId" = ${s.workspaceId}::uuid AND source."projectId" = ${s.projectId}::uuid
      AND source.status = 'open' AND NOT source."directFulfillment" AND NOT source."immediateSale"
      AND NOT EXISTS (
        SELECT 1 FROM "ErpWorkflowReadiness" observed
        WHERE observed."projectId" = source."projectId" AND observed."orderId" = source.id
      )
    ORDER BY source."createdAt" DESC, source.id
    LIMIT ${pageSize}
  `;
  const deadline = Date.now() + 1_000;
  for (const order of untracked) {
    if (Date.now() >= deadline) break;
    const ready = await isReady(order.id);
    const count = await tx.financeDelivery.count({
      where: { ...tenant(s), orderId: order.id },
    });
    const newRelease =
      ready && !!order.releasedAt && order.releasedAt >= publishedAt;
    await tx.erpWorkflowReadiness.create({
      data: {
        ...tenant(s),
        orderId: order.id,
        ready,
        epoch: newRelease ? 1 : 0,
        snapshotKey: String(count),
        nextCheckAt: new Date(now.getTime() + pollInterval),
      },
    });
    if (newRelease)
      await publishErpWorkflowEvent(
        tx,
        s,
        "order_ready",
        "sales.order",
        order.id,
        {
          orderId: order.id,
          readinessEpoch: 1,
          deliveryCount: count,
        },
      );
  }
}

async function followReadiness(
  tx: DbTx,
  s: Scope,
  now: Date,
  isReady: (orderId: string) => Promise<boolean>,
) {
  const rows = await tx.erpWorkflowReadiness.findMany({
    where: { ...tenant(s), nextCheckAt: { lte: now } },
    orderBy: [{ nextCheckAt: "asc" }, { orderId: "asc" }],
    take: pageSize,
  });
  const deadline = Date.now() + 1_000;
  for (const row of rows) {
    if (Date.now() >= deadline) break;
    const order = await tx.financeSaleOrder.findFirst({
      where: { ...tenant(s), id: row.orderId },
      select: { status: true },
    });
    const ended = !order || terminalOrderStatus.includes(order.status);
    const ready = !ended && (await isReady(row.orderId));
    const snapshotKey = String(
      await tx.financeDelivery.count({
        where: { ...tenant(s), orderId: row.orderId },
      }),
    );
    const transitioned =
      ready && (!row.ready || snapshotKey !== row.snapshotKey);
    const epoch = row.epoch + Number(transitioned);
    await tx.erpWorkflowReadiness.update({
      where: {
        projectId_orderId: { projectId: s.projectId, orderId: row.orderId },
      },
      data: {
        ready,
        epoch,
        snapshotKey,
        nextCheckAt: ended ? null : new Date(now.getTime() + pollInterval),
      },
    });
    if (transitioned)
      await publishErpWorkflowEvent(
        tx,
        s,
        "order_ready",
        "sales.order",
        row.orderId,
        {
          orderId: row.orderId,
          readinessEpoch: epoch,
          deliveryCount: Number(snapshotKey),
        },
      );
  }
}

async function periodicNeeded(tx: DbTx, s: Scope) {
  if (!erpWorkflowsEnabled() || !(await projectAvailable(tx, s))) return null;
  const target = await tx.erpWorkflowDefinition.findFirst({
    where: { ...tenant(s), activeVersionId: { not: null } },
    select: { id: true },
  });
  return target ? new Date(Date.now() + pollInterval) : null;
}

export const erpWorkflowPeriodic: PeriodicTask = {
  name: "sales-erp-workflows",
  nextDueAt: periodicNeeded,
  async run(s) {
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      const wakeAt = await periodicNeeded(tx, s);
      if (!wakeAt) return;
      const now = new Date();
      const versions = await versionsForTrigger(tx, s, "order_ready");
      const baseline = versions.sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
      )[0]?.createdAt;
      const actors: Scope[] = [];
      for (const id of new Set(versions.map(({ actorId }) => actorId))) {
        const actor = await readinessActor(tx, s, id);
        if (actor) actors.push(actor);
      }
      if (baseline && actors.length) {
        const isReady = async (orderId: string) => {
          for (const actor of actors)
            if (await workflowReady(tx, actor, orderId)) return true;
          return false;
        };
        await seedReadiness(tx, s, now, baseline, isReady);
        await followReadiness(tx, s, now, isReady);
      }
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT run.id FROM "ErpWorkflowRun" AS run
        JOIN "ErpWorkflowStep" AS step
          ON step."projectId" = run."projectId" AND step."runId" = run.id AND step."index" = run.cursor
        JOIN "ErpWorkflowDefinition" AS definition
          ON definition."projectId" = run."projectId" AND definition.id = run."definitionId"
        WHERE run."workspaceId" = ${s.workspaceId}::uuid AND run."projectId" = ${s.projectId}::uuid
          AND run.state = 'waiting' AND run."errorCode" = ANY(${pollableWaits}::text[])
          AND definition."activeVersionId" IS NOT NULL
          AND run."updatedAt" <= ${now}::timestamptz - interval '30 seconds' * power(2, least(5, greatest(0, step.attempt - 1)))
        ORDER BY run."updatedAt", run.id
        LIMIT ${pageSize}
      `;
      const waiting = await tx.erpWorkflowRun.findMany({
        where: { ...tenant(s), id: { in: due.map(({ id }) => id) } },
      });
      for (const run of waiting) await advanceQueue(tx, s, run);
      return { wakeAt };
    });
  },
};
