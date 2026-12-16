import { scoped } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { analyticsProvisionStore } from "./store.ts";
import { CONFIG_RENEW_MS } from "./contract.ts";
import { SITE_KIND } from "./service.ts";

/** This cleanup may only remove a previously propagated grant. Infrastructure
 * uncertainty is never interpreted as revocation, and it never grants/renews. */
export const analyticsRevocationTask: PeriodicTask = {
  name: "analytics-availability-cleanup",
  // Reuse the platform's explicit disabled-module cleanup exception. This is
  // revocation reconciliation, not analytics collection or license activation.
  retentionWhileDisabled: true,
  async nextDueAt(tx, scope) {
    if (!loadConfig().ANALYTICS_PROVISION_DATABASE_URL) return null;
    const count = await tx.entity.count({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        kind: SITE_KIND,
      },
    });
    return count ? new Date(Date.now() + CONFIG_RENEW_MS) : null;
  },
  async run(scope: Scope) {
    if (!loadConfig().ANALYTICS_PROVISION_DATABASE_URL) return;
    const hasSites = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      tx.entity.count({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          kind: SITE_KIND,
        },
      }),
    );
    if (!hasSites) return;
    // Exclusive cleanup serializes against shared provisioning locks: a sync
    // authorized just before disable cannot reactivate after this suspension.
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope.workspaceId + ":" + scope.projectId + ":analytics-availability"},0))`;
      if (await moduleActive(tx, scope, "analytics")) return;
      const store = analyticsProvisionStore();
      try {
        await store.suspendProject({
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        });
      } finally {
        await store.close();
      }
    });
    return { wakeAt: new Date(Date.now() + CONFIG_RENEW_MS) };
  },
};
