import { offerProvider } from "./customer-objects.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { routes } from "./routes.ts";
import { productRecallTrace } from "./regulatory-recall-trace.ts";
import { orderProductReference } from "./contract.ts";
import { customerMasterRoutes } from "./customer-master-routes.ts";
import { salesCustomerPartnerExtension } from "./customer-master.ts";
export const salesContributions: ModuleContributions = {
  unavailableCode: "SALES_DISABLED",
  routes: (context) => {
    routes(context);
    customerMasterRoutes(context);
  },
  businessPartnerExtension: salesCustomerPartnerExtension,
  productRecallTrace,
  orderProductReference,
  customerObjects: [offerProvider],
  files: { privateToModule: true },
};
