import { withSavepoint } from "../../../../../packages/db/src/index.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { reconcileCostWatch } from "./cost-proposals.ts";
import { recurringOrderScheduler } from "./recurring-orders.ts";

const SWEEP_LIMIT = 4;
const costProposalScheduler: SchedulerContribution = {
  async sweep(tx, scope, at) {
    if (!(await moduleActive(tx, scope, "purchasing"))) return { queued: 0 };
    const due = await tx.salesCostWatch.findMany({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        enabled: true,
        nextCheckAt: { lte: at },
      },
      orderBy: [{ nextCheckAt: "asc" }, { id: "asc" }],
      take: SWEEP_LIMIT,
    });
    let count = 0;
    for (const watch of due) {
      const result = await reconcileCostWatch(tx, scope, watch, at);
      if (result.proposal) count++;
    }
    return { queued: count };
  },
  async nextDueAt(tx, scope) {
    if (!(await moduleActive(tx, scope, "purchasing"))) return null;
    return (
      (
        await tx.salesCostWatch.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            enabled: true,
          },
          orderBy: { nextCheckAt: "asc" },
          select: { nextCheckAt: true },
        })
      )?.nextCheckAt ?? null
    );
  },
};

export const salesPricingScheduler: SchedulerContribution = {
  async sweep(tx, scope, at, fault) {
    const recurring = await withSavepoint(
      tx,
      () => recurringOrderScheduler.sweep(tx, scope, at, fault),
      () => {
        fault?.("module-scheduler-sales-recurring");
        return { queued: 0 };
      },
    );
    const proposals = await withSavepoint(
      tx,
      () => costProposalScheduler.sweep(tx, scope, at),
      () => {
        fault?.("module-scheduler-sales-cost-proposals");
        return { queued: 0 };
      },
    );
    return { queued: recurring.queued + proposals.queued };
  },
  async nextDueAt(tx, scope, at, fault) {
    const recurring = await withSavepoint(
      tx,
      () => recurringOrderScheduler.nextDueAt(tx, scope, at, fault),
      () => {
        fault?.("module-scheduler-sales-recurring");
        return null;
      },
    );
    const proposals = await withSavepoint(
      tx,
      () => costProposalScheduler.nextDueAt(tx, scope, at),
      () => {
        fault?.("module-scheduler-sales-cost-proposals");
        return null;
      },
    );
    if (!recurring) return proposals;
    if (!proposals) return recurring;
    return recurring < proposals ? recurring : proposals;
  },
};
