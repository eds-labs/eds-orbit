import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { purchaseReplacementReceiptOrigin } from "./order-replacements.ts";
import { purchaseReceiptOrigin } from "./order-receipts.ts";
import { supplierReturnOrigin } from "./supplier-returns.ts";
import { routes } from "./routes.ts";
import { supplierFeedJob, supplierFeedScheduler } from "./supplier-feed-job.ts";
import { purchasingPartnerExtension } from "./suppliers.ts";

export const purchasingContributions: ModuleContributions = {
  unavailableCode: "PURCHASING_DISABLED",
  routes,
  jobs: [supplierFeedJob],
  scheduler: supplierFeedScheduler,
  purchaseReceiptOrigin,
  purchaseReplacementReceiptOrigin,
  supplierReturnOrigin,
  businessPartnerExtension: purchasingPartnerExtension,
};
