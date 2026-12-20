import { scoped } from "../../../../../packages/db/src/index.ts";
import { expireStockHolds, nextStockHoldExpiry } from "./stock-holds.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { inventoryCommerceRoutes } from "./commerce-routes.ts";
import { inventoryCommerceTools } from "./commerce-tools.ts";
import { inventoryStockBlockActions, inventoryStockBlockTools } from "./mcp-stock-block.ts";
import { inventoryOperationSummaryRoutes } from "./operation-summary.ts";
import { routes } from "./routes.ts";
import { INVENTORY_MEDIA_DELIVERY_SCOPE } from "./media-file-routes.ts";
export const inventoryContributions: ModuleContributions = {
  unavailableCode: "INVENTORY_DISABLED",
  routes(context) {
    routes(context);
    inventoryOperationSummaryRoutes(context);
    inventoryCommerceRoutes(context);
  },
  tools: [...inventoryCommerceTools, ...inventoryStockBlockTools],
  actionTypes: inventoryStockBlockActions,
  periodic: [{
    name: "inventory-stock-hold-expiry",
    nextDueAt: nextStockHoldExpiry,
    async run(scope) {
      return scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await expireStockHolds(tx, scope, new Date());
        return { wakeAt: (await nextStockHoldExpiry(tx, scope)) ?? undefined };
      });
    },
  }],
  events: {
    publishes: [
      "inventory.bundle.version_activated",
      "inventory.bundle.component_stock_changed",
    ],
  },

  files: { privateToModule: true },
  apiScopes: [
    {
      key: INVENTORY_MEDIA_DELIVERY_SCOPE,
      access: "read",
      description: {
        en: "Read approved ERP media versions",
        de: "Freigegebene ERP-Medienversionen lesen",
      },
    },
  ],
};
