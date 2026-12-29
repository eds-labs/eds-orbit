import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";

export const commerceModule: ServerModule = {
  id: "commerce",
  version: "1.0.0",
  displayName: { en: "Commerce", de: "E-Commerce" },
  dependsOn: [],
  defaultEnabled: false,
  permissions: [COMMERCE_READ, { ...COMMERCE_MANAGE, sensitive: true }],
  entityKinds: [],
  tables: [
    "CommerceInstallation", "CommercePlatformAccount", "CommerceChannel",
    "CommerceKeyBinding", "CommerceKeyChannelGrant", "CommerceDiscoveryProposal",
    "CommerceInboxReceipt", "CommerceSyncState", "CommerceChannelChange",
    "CommerceSyncSnapshot", "CommerceSyncSnapshotEntry", "CommerceSyncCursor",
    "CommerceArticleAssignment", "CommerceListing", "CommerceCatalogProjection", "CommerceCatalogDirty",
    "CommerceContentPolicy", "CommerceContentOverride", "CommerceTaxonomyReport", "CommerceTaxonomyMapping",
    "CommerceContentApproval", "CommerceChannelMediaRelease",
    "CommercePriceProfile", "CommercePriceRelease", "CommercePriceTarget", "CommercePriceDirty",
    "CommerceStockRule",
    "CommerceOrderPolicy", "CommerceOrderMapping", "CommerceCustomerIdentity",
    "CommerceLifecycleEvent", "CommerceLifecycleEffect", "CommerceMethodRevision", "CommerceLifecycleProjection", "CommerceLifecycleDirty",
    "CommerceOrderImport", "CommerceOrderImportRevision", "CommerceOrderLineLink",
  ],
};
