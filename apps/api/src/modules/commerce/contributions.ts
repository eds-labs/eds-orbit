import { commerceLifecycleRoutes } from "./lifecycle-routes.ts";
import { commerceOrderRoutes } from "./order-routes.ts";
import { commerceOrderJob, commerceOrderReviewSource } from "./order-processing.ts";
import { commercePricingRoutes } from "./pricing-routes.ts";
import { priceRefreshSubscriber, priceScheduler } from "./pricing-sync.ts";
import { commercePricingAccess } from "./pricing-api.ts";
import { commerceResourceAccess } from "./resource-access.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { commerceCredentialAccess, commerceSalesChannels } from "./contract.ts";
import { commerceContentRoutes } from "./content-routes.ts";
import { commerceCatalogRoutes } from "./catalog-routes.ts";
import { commerceDiscoveryJob } from "./discovery.ts";
import { commerceMachineRoutes, commerceNativeRoutes } from "./routes.ts";
import { commerceApiScopes } from "./scopes.ts";
import { commerceSyncRetention } from "./sync.ts";
import { commercePartnerHistoryRoutes, commercePartnerOrderSource } from "./partner-history.ts";

export const commerceContributions: ModuleContributions = {
  apiScopes: commerceApiScopes,
  commerceSalesChannels,
  commercePartnerOrderSource,
  commerceSalesOrderReviewSource: commerceOrderReviewSource,
  commerceCredentialAccess,
  commercePricingAccess,
  commerceResourceAccess,
  routes: (context) => {
    commerceNativeRoutes(context);
    commerceMachineRoutes(context);
    commerceCatalogRoutes(context);
    commercePricingRoutes(context);
    commerceContentRoutes(context);
    commerceOrderRoutes(context);
    commerceLifecycleRoutes(context);
    commercePartnerHistoryRoutes(context);
  },
  scheduler: priceScheduler,
  events: { subscribes: [priceRefreshSubscriber] },
  jobs: [commerceDiscoveryJob, commerceOrderJob],
  periodic: [commerceSyncRetention],
};
