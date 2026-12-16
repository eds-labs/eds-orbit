import { scoped } from "../../../../../packages/db/src/index.ts";
import type {
  JobDef,
  SchedulerContribution,
} from "../../platform/jobs/types.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { list, data, DomainError } from "../../shared.ts";
import { CONFIG_RENEW_MS } from "./contract.ts";
import { SITE_KIND, SYNC_QUEUE, syncSite } from "./service.ts";
export const analyticsSyncJob: JobDef = {
  queueClass: SYNC_QUEUE,
  concurrency: 1,
  retryDelayMs: 5000,
  finalizeOnlyCurrentClaim: true,
  async handler({ scope, job }) {
    if (job.renewal !== "true") {
      await syncSite(scope, job.resourceId);
      return;
    }
    const ids = await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "analytics");
      return (await list(tx, scope, SITE_KIND))
        .slice(0, 100)
        .map((row) => row.id);
    });
    let failed = false;
    for (let i = 0; i < ids.length; i += 4) {
      const results = await Promise.allSettled(
        ids.slice(i, i + 4).map((id) => syncSite(scope, id)),
      );
      if (results.some((result) => result.status === "rejected")) failed = true;
    }
    if (failed) throw new DomainError("ANALYTICS_CONFIG_SYNC_FAILED", 503);
  },
};
export const analyticsScheduler: SchedulerContribution = {
  async sweep(tx, scope, at) {
    const rows = await list(tx, scope, SITE_KIND);
    if (
      !rows.some(
        (row) =>
          !data(row).lastSyncedAt ||
          at.getTime() - Date.parse(data(row).lastSyncedAt) >=
            CONFIG_RENEW_MS ||
          data(row).syncState !== "synced",
      )
    )
      return { queued: 0 };
    await enqueue(
      tx,
      scope,
      SYNC_QUEUE,
      scope.projectId,
      `analytics:renew:${scope.projectId}:${Math.floor(at.getTime() / CONFIG_RENEW_MS)}`,
      at,
      { renewal: "true" },
    );
    return { queued: 1 };
  },
  async nextDueAt(tx, scope, at) {
    const rows = await list(tx, scope, SITE_KIND);
    if (!rows.length) return null;
    const nextSlot =
      (Math.floor(at.getTime() / CONFIG_RENEW_MS) + 1) * CONFIG_RENEW_MS;
    return new Date(
      Math.min(
        ...rows.map((row) => {
          const due =
            Date.parse(data(row).lastSyncedAt ?? "1970-01-01") +
            CONFIG_RENEW_MS;
          return due <= at.getTime() ? nextSlot : due;
        }),
      ),
    );
  },
};
