import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";

export const purchasingModule: ServerModule = {
  id: "purchasing",
  version: "1.0.0",
  displayName: { en: "Purchasing", de: "Einkauf" },
  dependsOn: [],
  defaultEnabled: false,
  permissions,
  entityKinds: [],
  tables: [
    "PurchasingSupplier",
    "PurchasingSupplierGroup",
    "PurchasingSupplierNumber",
    "PurchasingSupplierSource",
    "PurchasingSourcePrice",
    "PurchasingOrderDraft",
    "PurchasingOrderDraftLine",
    "PurchasingOrderNumber",
    "PurchasingOrder",
    "PurchasingOrderLine",
    "PurchasingReceipt",
    "PurchasingReceiptLine",
    "PurchasingOrderCancellation",
    "PurchasingOrderCancellationLine",
    "PurchasingSupplierReturn",
    "PurchasingSupplierReturnLine",
    "PurchasingReplacement",
    "PurchasingReplacementReceipt",
  ],
};
