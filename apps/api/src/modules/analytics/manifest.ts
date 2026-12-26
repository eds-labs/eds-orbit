import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
export const analyticsModule: ServerModule = {
  id: "analytics",
  version: "0.1.0",
  displayName: { en: "Analytics", de: "Analytics" },
  defaultEnabled: false,
  dependsOn: [],
  entityKinds: [
    {
      kind: "analytics_production_acceptance_runs",
      description: "Project-scoped aggregate evidence for production Analytics acceptance",
      exported: false,
    },
    {
      kind: "analytics_imports",
      description: "Durable authorized historical aggregate transfer",
      exported: false,
    },
    {
      kind: "analytics_sites",
      description:
        "Durable native Analytics site configuration and convergence status",
      exported: false,
    },
  ],
  tables: [],
  permissions: [ANALYTICS_READ, ANALYTICS_MANAGE],
};
