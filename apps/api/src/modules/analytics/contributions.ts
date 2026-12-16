import { analyticsRevocationTask } from "./revocation.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { analyticsSwitchedOn } from "./gate.ts";
import { analyticsRoutes } from "./routes.ts";
import { analyticsScheduler, analyticsSyncJob } from "./jobs.ts";
import { publicSite } from "./service.ts";
export const analyticsContributions: ModuleContributions = {
  available: analyticsSwitchedOn,
  unavailableCode: "ANALYTICS_DISABLED",
  entitlementRequiredCode: "ANALYTICS_ENTITLEMENT_REQUIRED",
  routes: analyticsRoutes,
  scheduler: analyticsScheduler,
  jobs: [analyticsSyncJob],
  periodic: [analyticsRevocationTask],
  publicViews: {
    analytics_sites: (row) => ({
      ...row,
      data: publicSite(row as Parameters<typeof publicSite>[0]),
    }),
  },
};
