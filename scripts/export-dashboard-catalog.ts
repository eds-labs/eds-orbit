import { readFileSync, writeFileSync } from "node:fs";
import {
  dashboardRegistry,
  dashboardWidgetRegistry,
  standardDashboardLayout,
} from "../packages/studio/src/dashboard.ts";

const output = new URL("../docs/orbit-dashboard-catalog.json", import.meta.url);
const catalog =
  JSON.stringify(
    {
      schemaVersion: 1,
      dashboards: dashboardRegistry.map((dashboard) => ({
        ...dashboard,
        standardLayout: standardDashboardLayout(dashboard.id),
      })),
      widgets: dashboardWidgetRegistry.map((widget) => ({
        ...widget,
        globalPlacement: widget.dashboards.includes("orbit.home"),
        authorization: {
          entitlement: widget.module === "platform" ? "project" : "module",
          minimumRole: widget.minAccess ?? "viewer",
          permission: widget.permission ?? null,
          feature: widget.feature ?? null,
          erpTarget: widget.erpTarget ?? null,
        },
      })),
    },
    null,
    2,
  ) + "\n";

if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== catalog) {
    throw new Error(
      "Dashboard catalog is stale. Run pnpm exec tsx scripts/export-dashboard-catalog.ts.",
    );
  }
} else {
  writeFileSync(output, catalog);
}
