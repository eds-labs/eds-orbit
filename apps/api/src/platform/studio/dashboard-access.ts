import type { Config } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  dashboardRegistry,
  dashboardWidgetRegistry,
  standardDashboardLayout,
  validateDashboardLayout,
  type DashboardLayout,
} from "../../../../../packages/studio/src/dashboard.ts";
import { availableErpTargets } from "../erp/favorites.ts";
import { registeredPermission } from "../modules/contributions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { effectiveRole } from "../tenancy/module-roles.ts";
import { can, PROJECT_READ, PROJECT_WRITE } from "../tenancy/permissions.ts";
import { studioPermissions } from "./access.ts";
import type { StudioLayoutContract } from "./layouts.ts";

export type Dashboard = (typeof dashboardRegistry)[number];

export function dashboardLayoutContract(
  dashboard: Dashboard,
): StudioLayoutContract<DashboardLayout> {
  return {
    key: dashboard.id,
    module: dashboard.module,
    entity: "dashboard",
    label: dashboard.title,
    standardLayout: standardDashboardLayout(dashboard.id),
    // New input goes through the strict dashboard and permission validation
    // before being merged with preserved placements from stored revisions.
    validate: (input) => validateDashboardLayout(dashboard.id, input, "stored"),
  };
}

export function dashboardStudioPermissions(scope: Scope, dashboard: Dashboard) {
  return studioPermissions(scope, {
    view: { module: dashboard.module },
    runtimeRead: dashboard.permission
      ? (registeredPermission(dashboard.permission) ?? {
          ...PROJECT_READ,
          defaultRoles: [],
        })
      : PROJECT_READ,
    // These writes modify only Studio presentation. The dashboard's independent
    // read permission is checked before any project editor sees its metadata.
    runtimeWrite: PROJECT_READ,
  });
}

type RegistryGate = {
  module: string;
  permission?: string;
  minAccess?: "editor" | "owner";
  feature?: string;
  erpTarget?: string;
};

export async function dashboardAccess(
  tx: DbTx,
  scope: Scope,
  config: Config,
  modules?: ReadonlySet<string>,
) {
  const active = modules ?? (await enabledModules(tx, scope));
  const erp = availableErpTargets(scope, active, config);
  const flags: Readonly<Record<string, unknown>> = config;

  function allowed(entry: RegistryGate) {
    if (entry.module !== "platform" && !active.has(entry.module)) return false;
    const role = effectiveRole(scope, entry.module);
    if (role === "none") return false;
    if (entry.minAccess === "editor" && !can({ role }, PROJECT_WRITE))
      return false;
    if (entry.minAccess === "owner" && role !== "owner") return false;
    if (entry.permission) {
      const required = registeredPermission(entry.permission);
      if (!required || !can({ role }, required)) return false;
    }
    if (entry.erpTarget && !erp.has(entry.erpTarget)) return false;
    if (entry.feature === "erpFavorites") return erp.size > 0;
    return !entry.feature || flags[entry.feature] === "true";
  }

  return {
    dashboards: dashboardRegistry.filter((dashboard) => {
      if (dashboard.id === "orbit.home" && config.ORBIT_HOME_WIDGETS !== "true")
        return false;
      return allowed(dashboard);
    }),
    widgetsFor(dashboardId: string) {
      return new Set(
        dashboardWidgetRegistry
          .filter((entry) => {
            if (
              entry.status !== "active" ||
              !entry.dashboards.some((id) => id === dashboardId) ||
              !allowed(entry)
            )
              return false;
            const target = entry.dashboardErpTargets?.[dashboardId];
            return !target || erp.has(target);
          })
          .map(({ id }) => id),
      );
    },
  };
}
