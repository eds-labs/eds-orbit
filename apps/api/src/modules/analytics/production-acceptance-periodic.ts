import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { data } from "../../shared.ts";
import { productionPilotSchema } from "./production-acceptance-contract.ts";
import { runProductionAcceptance } from "./production-acceptance.ts";
import { SITE_KIND } from "./service.ts";

// Run after the morning Matomo import normally completes. A later stored
// correction is read on the next run or on an explicit owner recheck.
function scheduledTime(now: Date) {
  const at = new Date(now);
  at.setUTCHours(12, 0, 0, 0);
  return at;
}

async function activeOptions(tx: DbTx, scope: Scope) {
  const project = await tx.project.findUnique({
    where: { id: scope.projectId },
    select: { paused: true },
  });
  if (!project || project.paused) return [];
  return tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: SITE_KIND,
      data: { path: ["productionAcceptance", "active"], equals: true },
    },
    orderBy: { id: "asc" },
    take: 100,
    select: { id: true, data: true },
  });
}

export const analyticsProductionAcceptanceTask: PeriodicTask = {
  name: "analytics-production-acceptance",
  async nextDueAt(tx, scope) {
    if (!(await activeOptions(tx, scope)).length) return null;
    const now = new Date();
    const next = scheduledTime(now);
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  },
  async run(scope) {
    const now = new Date();
    const next = scheduledTime(now);
    if (now < next) return;
    next.setUTCDate(next.getUTCDate() + 1);
    const options = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      activeOptions(tx, scope),
    );
    if (!options.length) return;
    let blocked = false;
    for (const site of options) {
      try {
        const pilot = productionPilotSchema.parse(
          data(site).productionAcceptance,
        );
        const actor = await actorScope(
          scope.workspaceId,
          scope.projectId,
          pilot.startedBy,
        );
        if (!actor) {
          blocked = true;
          continue;
        }
        await runProductionAcceptance(actor, site.id, now, true);
      } catch {
        // Retry the authorized stored reads without recording error payloads.
        blocked = true;
      }
    }
    return {
      status: blocked ? "blocked" : "ok",
      wakeAt: blocked ? new Date(Math.min(+next, +now + 3_600_000)) : next,
    };
  },
};
