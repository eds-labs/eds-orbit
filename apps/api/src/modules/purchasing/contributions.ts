import { hasOpenStockPurchaseCommitment } from "./tracking-compatibility.ts";
import {
  inspectInventoryValuationReceipts,
  readPurchaseArticleTablePrices,
} from "./cost-basis.ts";
import { purchasingSupplierChanges } from "./partner-master-changes.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { purchaseReplacementReceiptOrigin } from "./order-replacements.ts";
import { purchaseReceiptOrigin } from "./order-receipts.ts";
import { readInventoryPlanningInbound, isInventoryPlanningDraftPending } from "./inventory-planning-inbound.ts";
import { PRICE_READ } from "./permissions.ts";
import { purchasingPricingReadTools } from "./mcp-pricing-tools.ts";
import { supplierReturnOrigin } from "./supplier-returns.ts";
import { routes } from "./routes.ts";
import { priceChangeAction, registerPriceChanges } from "../../platform/price-changes/contract.ts";
import { purchasingPriceChangeAdapter } from "./price-change-adapter.ts";
import { purchasingPriceCatalogRoutes } from "./price-change-routes.ts";
import { supplierFeedJob, supplierFeedScheduler } from "./supplier-feed-job.ts";
import { supplierNumberingRoutes } from "./supplier-numbering-routes.ts";
import { purchasingPartnerExtension } from "./suppliers.ts";

export const purchasingContributions: ModuleContributions = {
  articleTablePurchasePrices: readPurchaseArticleTablePrices,
  inventoryValuationReceiptEvidence: inspectInventoryValuationReceipts,
  assistant: { features: () => ["purchasing"], instructions: () => [] },
  tools: purchasingPricingReadTools,
  unavailableCode: "PURCHASING_DISABLED",
  actionTypes: { "purchasing.price_changes": priceChangeAction(purchasingPriceChangeAdapter) },
  routes(context) {
    routes(context);
    supplierNumberingRoutes(context);
    purchasingPriceCatalogRoutes(context);
    registerPriceChanges(context, purchasingPriceChangeAdapter);
  },
  files: { readPermission: PRICE_READ },
  jobs: [supplierFeedJob],
  scheduler: supplierFeedScheduler,
  hasOpenStockPurchaseCommitment,
  inventoryPlanningPurchasing: {
    inbound: readInventoryPlanningInbound,
    draftPending: isInventoryPlanningDraftPending,
  },
  purchaseReceiptOrigin,
  purchaseReplacementReceiptOrigin,
  supplierReturnOrigin,
  businessPartnerExtension: {
    ...purchasingPartnerExtension,
    changeSource: purchasingSupplierChanges,
  },
};
