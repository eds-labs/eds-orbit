import { commerceResourceAccess } from "./resource-access.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { commerceCredentialAccess, commerceSalesChannels } from "./contract.ts";
import { commerceContentRoutes } from "./content-routes.ts";
import { commerceCatalogRoutes } from "./catalog-routes.ts";
import { commerceDiscoveryJob } from "./discovery.ts";
import { commerceMachineRoutes, commerceNativeRoutes } from "./routes.ts";
import { commerceApiScopes } from "./scopes.ts";
import { commerceSyncRetention } from "./sync.ts";

export const commerceContributions: ModuleContributions = {
  apiScopes: commerceApiScopes,
  commerceSalesChannels,
  commerceCredentialAccess,
  commerceResourceAccess,
  routes: (context) => {
    commerceNativeRoutes(context);
    commerceMachineRoutes(context);
    commerceCatalogRoutes(context);
    commerceContentRoutes(context);
  },
  jobs: [commerceDiscoveryJob],
  periodic: [commerceSyncRetention],
};
