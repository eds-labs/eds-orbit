import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { permissions } from "./permissions.ts";
export const logisticsModule: ServerModule = {
  id: "logistics",
  version: "2.0.0",
  displayName: { en: "Logistics", de: "Logistik" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [],
  permissions,
  tables: [
    "FinanceShipment",
    "LogisticsShippingClass",
    "LogisticsPackaging",
    "LogisticsPackagingPreference",
    "LogisticsShipmentPackaging",
    "FinanceTrackingEvent",
    "FinanceReturnCase",
    "LogisticsReturnLine",
    "LogisticsReturnReceipt",
    "LogisticsReturnReceiptLine",
    "LogisticsReturnDisposition",
    "LogisticsReturnDispositionLine",
    "LogisticsReturnReplacement",
    "LogisticsDirectFulfillment",
  ],
};
