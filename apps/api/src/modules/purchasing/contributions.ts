import { purchasingSupplierChanges } from "./partner-master-changes.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { purchaseReplacementReceiptOrigin } from "./order-replacements.ts";
import { purchaseReceiptOrigin } from "./order-receipts.ts";
import { PRICE_READ } from "./permissions.ts";
import { supplierReturnOrigin } from "./supplier-returns.ts";
import { routes } from "./routes.ts";
import { supplierFeedJob, supplierFeedScheduler } from "./supplier-feed-job.ts";
import { supplierNumberingRoutes } from "./supplier-numbering-routes.ts";
import { purchasingPartnerExtension } from "./suppliers.ts";

export const purchasingContributions: ModuleContributions = {
  unavailableCode: "PURCHASING_DISABLED",
  routes(context) {
    routes(context);
    supplierNumberingRoutes(context);
  },
  files: { readPermission: PRICE_READ },
  jobs: [supplierFeedJob],
  scheduler: supplierFeedScheduler,
  purchaseReceiptOrigin,
  purchaseReplacementReceiptOrigin,
  supplierReturnOrigin,
  businessPartnerExtension: {
    ...purchasingPartnerExtension,
    changeSource: purchasingSupplierChanges,
  },
};
