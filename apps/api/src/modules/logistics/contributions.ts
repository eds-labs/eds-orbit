import { erpLogisticsEvents } from "../../platform/events/erp-workflow-events.ts";
import { returnLabelRoutes } from "./return-label-routes.ts";
import { tariffAdminRoutes } from "./tariff-routes.ts";
import { shippingMasterRoutes } from "./shipping-master-routes.ts";
import { packagingRoutes } from "./packaging-routes.ts";
import { requireActiveShippingClass, shippingClassRoutes } from "./shipping-classes.ts";
import { shipmentProvider, returnProvider } from "./customer-objects.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { logisticsCommerceRoutes, logisticsCommerceTools } from "./commerce-read.ts";
import { logisticsOperationSummaryRoutes } from "./operation-summary.ts";
import { routes } from "./routes.ts";
import { shipmentWorkflowTrackingTask } from "./workflow-tracking.ts";
import { productRecallTrace } from "./regulatory-recall-trace.ts";
export const logisticsContributions: ModuleContributions = {
  events: { publishes: erpLogisticsEvents },
  unavailableCode: "LOGISTICS_DISABLED",
  routes(context) {
    routes(context);
    logisticsOperationSummaryRoutes(context);
    logisticsCommerceRoutes(context);
    shippingClassRoutes(context);
    packagingRoutes(context);
    shippingMasterRoutes(context);
    tariffAdminRoutes(context);
    returnLabelRoutes(context);
  },
  tools: logisticsCommerceTools,
  periodic: [shipmentWorkflowTrackingTask],
  validateShippingClass: requireActiveShippingClass,
  productRecallTrace,
  customerObjects: [shipmentProvider, returnProvider],
  files: { privateToModule: true },
};
