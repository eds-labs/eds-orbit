import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const inventoryModule: ServerModule = {
  id: "inventory",
  version: "2.0.0",
  displayName: { en: "Inventory", de: "Warenwirtschaft" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  permissions,
  tables: [
    "FinanceStockItem",
    "FinanceStockMovement",
    "InventoryArticle",
    "InventoryCategory",
    "InventoryArticleCategory",
    "InventoryItemGroup",
    "ErpTag",
    "InventoryArticleTag",
    "InventoryArticleIdentifier",
    "InventoryArticleUnit",
    "InventoryUnit",
    "ProjectListPreference",
  ],
};
