import { inReservationAutomation } from "../../platform/tenancy/reservation-automation.ts";
import { reservationSettings } from "./reservation-policy.ts";
import { z } from "zod";
import { stockRedistributionSettings } from "../../../../../packages/schemas/src/sales-stock-redistribution.ts";
import { publishErpWorkflowPrerequisite } from "../../platform/events/erp-workflow-events.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireRunningProject } from "../erp-workflows/definitions.ts";
import { audit, create, DomainError, hash, update } from "../../shared.ts";
import { reservationStockPositions } from "../inventory/contract.ts";
import {
  SALES_STOCK_REDISTRIBUTION_KIND,
  SALES_STOCK_REDISTRIBUTION_SETTINGS_KIND,
} from "./manifest.ts";
import { requireModule } from "./gate.ts";
import { SETTINGS, WRITE } from "./permissions.ts";
import { distributeBacklog } from "./receipt-allocation.ts";

const queue = "sales-stock-redistribution";
const quantity = z.int().positive();
const source = z.object({
  movementId: z.uuid(),
  stockItemId: z.uuid(),
  quantity,
});
const reasonType = z.enum(["reservation", "cancellation", "revision", "expiry"]);
const record = z.object({
  sourceKey: z.string(),
  actorId: z.string(),
  orderId: z.uuid(),
  reason: reasonType,
  generation: z.int(),
  automationGeneration: z.int().optional(),
  movements: z.array(z.uuid()),
  excluded: z.array(z.uuid()),
  remaining: z.array(source),
  page: z.int(),
  status: z.enum(["queued", "completed", "stopped"]),
});

export type ReservationMovement = {
  id: string;
  itemId: string;
  reservedDelta: number;
  lineId: string;
};

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function settingsRow(tx: DbTx, s: Scope) {
  return tx.entity.findFirst({
    where: { ...tenant(s), kind: SALES_STOCK_REDISTRIBUTION_SETTINGS_KIND },
  });
}

export async function readStockRedistributionSettings(tx: DbTx, s: Scope) {
  const row = await settingsRow(tx, s);
  return row
    ? stockRedistributionSettings.parse({
        ...(row.data as object),
        version: row.version,
      })
    : { enabled: false, version: 0 };
}

export async function saveStockRedistributionSettings(
  tx: DbTx,
  s: Scope,
  input: z.infer<typeof stockRedistributionSettings>,
) {
  authorize(s, SETTINGS);
  await requireRunningProject(tx, s);
  const row = await settingsRow(tx, s);
  const enabled = row
    ? stockRedistributionSettings.parse({
        ...(row.data as object),
        version: row.version,
      }).enabled
    : false;
  if (enabled === input.enabled) return { enabled, version: row?.version ?? 0 };
  if ((row?.version ?? 0) !== input.version)
    throw new DomainError("SALES_STOCK_REDISTRIBUTION_SETTINGS_CHANGED", 409);
  const data = { enabled: input.enabled };
  const saved = row
    ? await update(tx, s, row, data)
    : await create(tx, s, SALES_STOCK_REDISTRIBUTION_SETTINGS_KIND, data);
  await audit(tx, s, "sales.backlog.release.configured", saved.id, {
    ...data,
    version: saved.version,
  });
  return { ...data, version: saved.version };
}

/** Runs in the originating Sales transaction, after all reservation changes are known. */
export async function queueReleasedStock(
  tx: DbTx,
  s: Scope,
  orderId: string,
  reason: z.infer<typeof reasonType>,
  entries: readonly ReservationMovement[],
) {
  const automation = reason === "expiry" ? await reservationSettings(tx, s) : null;
  if (reason === "expiry" && (s.userId !== "worker" || !automation?.enabled))
    throw new DomainError("SALES_STOCK_REDISTRIBUTION_STOPPED", 409);
  const released = entries.filter(({ reservedDelta }) => reservedDelta < 0);
  if (!released.length) return;
  const settings = await readStockRedistributionSettings(tx, s);
  if (!settings.enabled) return;
  const balances = new Map<string, number>();
  for (const { itemId, reservedDelta } of entries)
    balances.set(itemId, (balances.get(itemId) ?? 0) - reservedDelta);
  const remaining = released.flatMap(({ id, itemId, reservedDelta }) => {
    const amount = Math.min(-reservedDelta, balances.get(itemId) ?? 0);
    if (amount <= 0) return [];
    balances.set(itemId, (balances.get(itemId) ?? 0) - amount);
    return [{ movementId: id, stockItemId: itemId, quantity: amount }];
  });
  if (!remaining.length) return;
  const movements = released.map(({ id }) => id).sort();
  const sourceKey = hash(movements);
  if (
    await tx.entity.findFirst({
      where: {
        ...tenant(s),
        kind: SALES_STOCK_REDISTRIBUTION_KIND,
        data: { path: ["sourceKey"], equals: sourceKey },
      },
      select: { id: true },
    })
  )
    return;
  const stored = await create(
    tx,
    s,
    SALES_STOCK_REDISTRIBUTION_KIND,
    record.parse({
      sourceKey,
      actorId: s.userId,
      orderId,
      reason,
      generation: settings.version,
      automationGeneration: automation?.version,
      movements,
      excluded: [...new Set(released.map(({ lineId }) => lineId))],
      remaining,
      page: 0,
      status: "queued",
    }),
  );
  await enqueue(
    tx,
    s,
    queue,
    stored.id,
    `${queue}:${sourceKey}:0`,
    new Date(),
    { page: "0" },
  );
  await audit(tx, s, "sales.backlog.release.queued", stored.id, {
    orderId,
    reason,
    movements,
    remaining,
  });
}

async function stopRedistribution(
  tx: DbTx,
  s: Scope,
  job: Record<string, unknown>,
  code: string,
) {
  const id = z.uuid().parse(job.resourceId);
  const row = await tx.entity.findFirst({
    where: { ...tenant(s), id, kind: SALES_STOCK_REDISTRIBUTION_KIND },
  });
  if (!row) return;
  const pending = record.parse(row.data);
  if (pending.status !== "queued" || String(pending.page) !== job.page) return;
  await update(tx, s, row, { ...pending, status: "stopped" });
  await audit(tx, s, "sales.backlog.release.stopped", id, {
    orderId: pending.orderId,
    code,
  });
}

export const stockRedistributionJob: JobDef = {
  queueClass: queue,
  finalizeOnlyCurrentClaim: true,
  async handler({ scope: s, job }) {
    const id = z.uuid().parse(job.resourceId);
    await scoped(s.workspaceId, s.projectId, async (tx) => {
      const row = await tx.entity.findFirst({
        where: { ...tenant(s), id, kind: SALES_STOCK_REDISTRIBUTION_KIND },
      });
      if (!row) return;
      const pending = record.parse(row.data);
      if (pending.status !== "queued" || String(pending.page) !== job.page)
        return;
      const config = await readStockRedistributionSettings(tx, s);
      const automation = pending.reason === "expiry" ? await reservationSettings(tx, s) : null;
      const member = pending.reason !== "expiry" && await actorScope(
        s.workspaceId, s.projectId, pending.actorId,
      );
      const actor = pending.reason === "expiry"
        ? (pending.actorId === "worker" && automation?.enabled &&
            automation.version === pending.automationGeneration
          ? { ...s, userId: "worker", role: "owner" as const }
          : null)
        : member && moduleScope(member, "sales");
      try {
        if (!config.enabled || config.version !== pending.generation || !actor)
          throw new DomainError("SALES_STOCK_REDISTRIBUTION_STOPPED", 409);
        await requireModule(tx, actor);
        authorize(actor, WRITE);
        await requireRunningProject(tx, actor);
        if (automation) await inReservationAutomation(tx, actor, "redistribution", () => reservationStockPositions(tx, actor, [], true));
        else await reservationStockPositions(tx, actor, [], true);
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          ![403, 404, 409].includes(error.status)
        )
          throw error;
        await stopRedistribution(tx, s, job, error.code);
        return;
      }
      if (!actor) return;
      const receipts = pending.remaining.map((entry) => ({
        ...entry,
        allocated: 0,
        allocatedLines: new Set<string>(),
      }));
      const distribute = () => distributeBacklog(
        tx,
        actor,
        receipts,
        {
          operation: `${queue}:${pending.sourceKey}:${pending.page}`,
          auditSource: "release",
          excluded: pending.excluded,
          limit: 25,
          deadline: performance.now() + 4_000,
          continue: true,
        },
      );
      const { more, visited, affected, skippedLines } = await (automation
        ? inReservationAutomation(tx, actor, "redistribution", distribute)
        : distribute());
      const remaining = receipts.flatMap(
        ({ allocated, allocatedLines: _lines, ...entry }) =>
          entry.quantity > allocated
            ? [{ ...entry, quantity: entry.quantity - allocated }]
            : [],
      );
      const page = pending.page + 1;
      await update(tx, s, row, {
        ...pending,
        page,
        remaining,
        excluded: [...pending.excluded, ...visited],
        status: more ? "queued" : "completed",
      });
      await audit(tx, actor, "sales.backlog.release.distributed", id, {
        sourceOrderId: pending.orderId,
        page,
        affected,
        skippedLines,
        movements: receipts.map(
          ({ movementId, allocated, allocatedLines }) => ({
            movementId,
            allocated,
            lines: [...allocatedLines],
          }),
        ),
        remaining,
      });
      for (const orderId of new Set([pending.orderId, ...affected]))
        await publishErpWorkflowPrerequisite(tx, actor, orderId, "stock");
      if (more)
        await enqueue(
          tx,
          actor,
          queue,
          id,
          `${queue}:${pending.sourceKey}:${page}`,
          new Date(),
          { page: String(page) },
        );
    });
  },
  onBlockedByPause: (tx, job, s) =>
    stopRedistribution(tx, s, job, "PROJECT_PAUSED"),
  onBlockedByModule: (tx, job, s) =>
    stopRedistribution(tx, s, job, "SALES_DISABLED"),
};
