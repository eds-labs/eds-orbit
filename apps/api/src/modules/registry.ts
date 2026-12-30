import { bindPackTaskPublisher } from "../platform/packtisch/assignments.ts";
import { publishPackTask } from "./packtisch/assignment.ts";
import { bindPackPrint, type PackPrintPort } from "../platform/packtisch/print-port.ts";
import { requireDocumentOutput } from "./erp-workflows/output/access.ts";
import {
  acknowledgePrint, claimDevicePrint, inspectDevicePrint, hasStationPrintWork, listStationPrintStatus, queuePrint, readPrintPdf,
  renewDevicePrint, reprint,
} from "./erp-workflows/output/print.ts";
import { wakePrintedRuns } from "./erp-workflows/output/print-wake.ts";
import { packtischModule } from "./packtisch/manifest.ts";
import { analyticsModule } from "./analytics/manifest.ts";
import { analyticsContributions } from "./analytics/contributions.ts";
import { installedModuleDefinitions, moduleDefinition } from "../../../../packages/module-contracts/src/catalog.ts";
import { crmModule } from "./crm/manifest.ts";
import { crmContributions } from "./crm/contributions.ts";
import { salesModule } from "./sales/manifest.ts";
import { salesContributions } from "./sales/contributions.ts";
import { inventoryModule } from "./inventory/manifest.ts";
import { inventoryContributions } from "./inventory/contributions.ts";
import { purchasingModule } from "./purchasing/manifest.ts";
import { purchasingContributions } from "./purchasing/contributions.ts";
import { representativesModule } from "./representatives/manifest.ts";
import { representativesContributions } from "./representatives/contributions.ts";
import { commerceModule } from "./commerce/manifest.ts";
import { commerceContributions } from "./commerce/contributions.ts";
import { logisticsModule } from "./logistics/manifest.ts";
import { logisticsContributions } from "./logistics/contributions.ts";
import { directFulfillmentRoutes } from "./logistics/direct-fulfillment-routes.ts";
import { contractsModule } from "./contracts/manifest.ts";
import { contractsContributions } from "./contracts/contributions.ts";
import { customer_portalModule } from "./customer-portal/manifest.ts";
import { customer_portalContributions } from "./customer-portal/contributions.ts";
import { hrModule } from "./hr/manifest.ts";
import { hrContributions } from "./hr/contributions.ts";
import { assetsModule } from "./assets/manifest.ts";
import { assetsContributions } from "./assets/contributions.ts";
import { qualityModule } from "./quality/manifest.ts";
import { qualityContributions } from "./quality/contributions.ts";
import { collaborationModule } from "./collaboration/manifest.ts";
import { collaborationContributions } from "./collaboration/contributions.ts";
import {
  validateRegistry,
  type ServerModule,
  type ValidatedRegistry,
} from "../../../../packages/module-contracts/src/index.ts";
import { platformDeclaration } from "../platform/modules/platform-declaration.ts";
import { knowledgeModule } from "./knowledge/manifest.ts";
import { marketingModule } from "./marketing/manifest.ts";
import { supportModule } from "./support/manifest.ts";
import { supportContributions } from "./support/contributions.ts";
import { financeModule } from "./finance/manifest.ts";
import { financeContributions } from "./finance/contributions.ts";
import { workModule } from "./work/manifest.ts";
import { workContributions } from "./work/contributions.ts";
import { issuesModule } from "./issues/manifest.ts";
import { issuesContributions } from "./issues/contributions.ts";
import { socialModule } from "./social/manifest.ts";
import { webmailModule } from "./webmail/manifest.ts";
import { socialContributions } from "./social/contributions.ts";
import { webmailContributions } from "./webmail/contributions.ts";
import { adsModule } from "./ads/manifest.ts";
import { adsContributions } from "./ads/contributions.ts";
import { cmsModule } from "./cms/manifest.ts";
import { cmsContributions } from "./cms/contributions.ts";
import { seoModule } from "./seo/manifest.ts";
import { seoContributions } from "./seo/contributions.ts";
import { marketingContributions } from "./marketing/contributions.ts";
import { knowledgeContributions } from "./knowledge/contributions.ts";
import {
  registerContributions,
  type ModuleContributions,
} from "../platform/modules/contributions.ts";
import { platformContributions } from "../platform/modules/platform-contributions.ts";
import type { RoutesContribution } from "../platform/http/routes.ts";
import { studioProfileCatalog } from "../platform/studio/profile-catalog.ts";
import { registerStudioProfileAdminRoutes } from "../platform/studio/profile-admin-routes.ts";
import { registerStudioProfileRuntimeRoutes } from "../platform/studio/profile-runtime-routes.ts";
import type { StudioViewRegistration } from "../platform/studio/access.ts";
import { registerStudioDashboardRoutes } from "../platform/studio/dashboard-routes.ts";
import { registerStudioRoutes } from "../platform/studio/routes.ts";
import { registerStudioTableRoutes, type StudioTableRegistration } from "../platform/studio/table-routes.ts";
import { salesOfferDetailStudioView, salesOfferQuickStudioView } from "../../../../packages/studio/src/sales-offer-editor.ts";
import { salesOfferListTable } from "../../../../packages/studio/src/sales-offer-list.ts";
import { salesOrderListTable } from "../../../../packages/studio/src/sales-order-list.ts";
import { salesBacklogTable } from "../../../../packages/studio/src/sales-backlog.ts";
import { salesCockpitTable } from "../../../../packages/studio/src/sales-cockpit.ts";
import { salesInvoiceDetailStudioView, salesInvoiceListTable, salesInvoiceQuickStudioView } from "../../../../packages/studio/src/sales-invoices.ts";
import { salesDeliveryDetailStudioView, salesDeliveryListTable, salesDeliveryQuickStudioView } from "../../../../packages/studio/src/sales-deliveries.ts";
import { salesOrderConfirmationStudioView, salesOrderConfirmationTable } from "../../../../packages/studio/src/sales-order-confirmation.ts";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
} from "../../../../packages/studio/src/sales-order-record.ts";
import { commerceStudioDetails } from "../../../../packages/studio/src/commerce-details.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./commerce/permissions.ts";
import { commerceWorklistStudioTables, partnerChildStudioTables, partnerListTable, studioTableDefinitions } from "../../../../packages/studio/src/table-references.ts";
import { advancedArticleStudioView, articleStudioView } from "../../../../packages/studio/src/inventory.ts";
import {
  warehouseDetailStudioView,
  warehouseLocationStudioView,
} from "../../../../packages/studio/src/inventory-warehouses.ts";
import { fullArticleStudioView } from "../../../../packages/studio/src/inventory-full.ts";
import {
  partnerDetailStudioView,
  partnerQuickEditStudioView,
} from "../../../../packages/studio/src/crm-partner.ts";
import {
  customerDetailStudioView,
  customerListTable,
  customerQuickStudioView,
} from "../../../../packages/studio/src/sales-customer.ts";
import {
  supplierDetailStudioView,
  supplierQuickStudioView,
  supplierStudioTables,
} from "../../../../packages/studio/src/purchasing-supplier.ts";
import {
  logisticsReturnDetailStudioView,
  logisticsReturnListTable,
  logisticsReturnQuickStudioView,
} from "../../../../packages/studio/src/logistics-returns.ts";
import { dispatchListTable, dispatchQuickStudioView } from "../../../../packages/studio/src/logistics-dispatch.ts";
import { shippingProfileStudioView } from "../../../../packages/studio/src/logistics-settings.ts";
import { READ as logisticsRead, SETTINGS as logisticsSettings, WRITE as logisticsWrite } from "./logistics/permissions.ts";
import { READ as purchasingRead, WRITE as purchasingWrite } from "./purchasing/permissions.ts";
import { READ as salesRead, WRITE as salesWrite, SETTINGS as salesSettings } from "./sales/permissions.ts";
import { salesRecurringOrdersStudioView } from "../../../../packages/studio/src/sales-recurring-orders.ts";
import { partnerContactStudioView } from "../../../../packages/studio/src/crm.ts";
import { quickArticleStudioView } from "../../../../packages/studio/src/inventory-quick.ts";
import { quickPartnerStudioView } from "../../../../packages/studio/src/crm-quick.ts";
import { READ as crmRead, WRITE as crmWrite } from "./crm/permissions.ts";
import { READ as inventoryRead, WRITE as inventoryWrite } from "./inventory/permissions.ts";

/**
 * The static module registry (ADR 0009, AD-01). The API and the worker are
 * the only importers; both validate it when they start.
 */
const implementations: readonly ServerModule[] = [
  crmModule,
  salesModule,
  inventoryModule,
  purchasingModule,
  representativesModule,
  commerceModule,
  logisticsModule,
  packtischModule,
  contractsModule,
  customer_portalModule,
  hrModule,
  assetsModule,
  qualityModule,
  collaborationModule,

  knowledgeModule,
  marketingModule,
  supportModule,
  financeModule,
  workModule,
  issuesModule,
  socialModule,
  webmailModule,
  adsModule,
  cmsModule,
  seoModule,
  analyticsModule,
];

/** Catalog order and metadata are shared with web; implementations must match exactly. */
export const modules: readonly ServerModule[] = installedModuleDefinitions.map((definition) => {
  const implementation = implementations.find((module) => module.id === definition.id);
  if (!implementation) throw new Error(`Missing server implementation: ${definition.id}`);
  return { ...implementation, definition, displayName: definition.displayName, version: definition.version, dependsOn: definition.dependsOn };
});
if (implementations.some((module) => !moduleDefinition(module.id))) throw new Error("Uncatalogued server implementation");

type ExtraModule = {
  module: ServerModule;
  contributions: ModuleContributions;
};
// Modules that exist only in tests (WP4.1); empty in the API and the worker.
let testModules: readonly ExtraModule[] = [];

/**
 * Test hook (WP4.1): adds modules that exist only in tests, such as the
 * fixture module that proves a third module plugs in through the contracts.
 * The API and the worker never call it.
 */
export function registerTestModules(extra: readonly ExtraModule[]) {
  testModules = extra;
  validated = undefined;
}

let validated: ValidatedRegistry | undefined;
/** The validated registry; throws MODULE_REGISTRY_INVALID on a broken manifest. */
export function moduleRegistry(): ValidatedRegistry {
  validated ??= validateRegistry(
    [...modules, ...testModules.map((m) => m.module)],
    platformDeclaration,
  );
  return validated;
}

// Cross-module routes are wired here because Platform cannot import business modules.
export const applicationPlatformRoutes: RoutesContribution = (context) => {
  platformContributions.routes?.(context);
  directFulfillmentRoutes(context);
  const {
    ORBIT_STUDIO_ARTICLE,
    ORBIT_STUDIO_ARTICLE_FULL,
    ORBIT_STUDIO_ADVANCED,
    ORBIT_STUDIO_PARTNER,
    ORBIT_STUDIO_PARTNER_FULL,
    ORBIT_STUDIO_CUSTOMERS,
    ORBIT_STUDIO_SALES_WORKSPACES,
    ORBIT_STUDIO_RETURNS,
    ORBIT_SALES_DISPATCH_WORKSPACE,
    ORBIT_STUDIO_SUPPLIERS,
    ORBIT_STUDIO_TABLES,
    ORBIT_STUDIO_QUICK_EDIT,
  } = context.config;
  const forms: StudioViewRegistration[] = [
    ...(ORBIT_STUDIO_TABLES === "true"
      ? [
          { view: shippingProfileStudioView, runtimeRead: logisticsSettings, runtimeWrite: logisticsSettings },
          ...[warehouseDetailStudioView, warehouseLocationStudioView].map((view) => ({
            view, runtimeRead: inventoryRead, runtimeWrite: inventoryWrite,
          })),
          ...Object.values(commerceStudioDetails).map((view) => ({
            view, runtimeRead: COMMERCE_READ, runtimeWrite: COMMERCE_MANAGE,
          })),
        ]
      : []),
    ...(ORBIT_STUDIO_ARTICLE === "true"
      ? [{
          view: ORBIT_STUDIO_ADVANCED === "true" ? advancedArticleStudioView : articleStudioView,
          runtimeRead: inventoryRead,
          runtimeWrite: inventoryWrite,
        }]
      : []),
    ...(ORBIT_STUDIO_ARTICLE_FULL === "true"
      ? [{ view: fullArticleStudioView, runtimeRead: inventoryRead, runtimeWrite: inventoryWrite }]
      : []),
    ...(ORBIT_STUDIO_PARTNER === "true"
      ? [{ view: partnerContactStudioView, runtimeRead: crmRead, runtimeWrite: crmWrite }]
      : []),
    ...(ORBIT_STUDIO_PARTNER_FULL === "true"
      ? [
          { view: partnerDetailStudioView, runtimeRead: crmRead, runtimeWrite: crmWrite },
          { view: partnerQuickEditStudioView, runtimeRead: crmRead, runtimeWrite: crmWrite },
        ]
      : []),
    ...(ORBIT_STUDIO_CUSTOMERS === "true"
      ? [
          { view: customerDetailStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: customerQuickStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
        ]
      : []),
    ...(ORBIT_STUDIO_SALES_WORKSPACES === "true"
      ? [
          { view: salesOrderQuickStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesOrderDetailStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesOfferDetailStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesOfferQuickStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesOrderConfirmationStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesDeliveryQuickStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesDeliveryDetailStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesInvoiceQuickStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesInvoiceDetailStudioView, runtimeRead: salesRead, runtimeWrite: salesWrite },
          { view: salesRecurringOrdersStudioView, runtimeRead: salesSettings, runtimeWrite: salesSettings },
        ]
      : []),
    ...(ORBIT_SALES_DISPATCH_WORKSPACE === "true"
      ? [{ view: dispatchQuickStudioView, runtimeRead: logisticsRead, runtimeWrite: logisticsWrite }]
      : []),
    ...(ORBIT_STUDIO_RETURNS === "true"
      ? [
          { view: logisticsReturnQuickStudioView, runtimeRead: logisticsRead, runtimeWrite: logisticsWrite },
          { view: logisticsReturnDetailStudioView, runtimeRead: logisticsRead, runtimeWrite: logisticsWrite },
        ]
      : []),
    ...(ORBIT_STUDIO_SUPPLIERS === "true"
      ? [
          { view: supplierDetailStudioView, runtimeRead: purchasingRead, runtimeWrite: purchasingWrite },
          { view: supplierQuickStudioView, runtimeRead: purchasingRead, runtimeWrite: purchasingWrite },
        ]
      : []),
    ...(ORBIT_STUDIO_QUICK_EDIT === "true"
      ? [
          { view: quickArticleStudioView, runtimeRead: inventoryRead, runtimeWrite: inventoryWrite },
          { view: quickPartnerStudioView, runtimeRead: crmRead, runtimeWrite: crmWrite },
        ]
      : []),
  ];
  const formKeys = new Set([
    ...Object.values(commerceStudioDetails).map(({ key }) => key),
    shippingProfileStudioView.key,
    warehouseDetailStudioView.key,
    warehouseLocationStudioView.key,
    articleStudioView.key,
    advancedArticleStudioView.key,
    fullArticleStudioView.key,
    partnerContactStudioView.key,
    quickArticleStudioView.key,
    quickPartnerStudioView.key,
    partnerDetailStudioView.key,
    partnerQuickEditStudioView.key,
    customerDetailStudioView.key,
    customerQuickStudioView.key,
    salesOrderQuickStudioView.key,
    salesOrderDetailStudioView.key,
    salesOfferDetailStudioView.key,
    salesOfferQuickStudioView.key,
    salesOrderConfirmationStudioView.key,
    salesDeliveryQuickStudioView.key,
    salesDeliveryDetailStudioView.key,
    salesInvoiceQuickStudioView.key,
    salesInvoiceDetailStudioView.key,
    logisticsReturnQuickStudioView.key,
    dispatchQuickStudioView.key,
    logisticsReturnDetailStudioView.key,
    supplierDetailStudioView.key,
    supplierQuickStudioView.key,
  ]);
  const childTables = new Set(partnerChildStudioTables);
  const supplierTables = new Set(supplierStudioTables);
  const tables: StudioTableRegistration[] = studioTableDefinitions.filter((definition) => {
    if (definition.module === "commerce" && context.config.ORBIT_COMMERCE !== "true") return false;
    if ([
      commerceWorklistStudioTables["stock-rules"],
      commerceWorklistStudioTables["stock-allocations"],
      commerceWorklistStudioTables["stock-conflicts"],
      commerceWorklistStudioTables.reservations,
    ].includes(definition) && context.config.ORBIT_COMMERCE_CHANNEL_STOCK !== "true") return false;
    if ((definition.id === "commerce.order-lifecycle" || definition === commerceWorklistStudioTables["open-follow-up"]) &&
      (context.config.ORBIT_COMMERCE_ORDER_LIFECYCLE !== "true" || context.config.ORBIT_COMMERCE_ORDER_IMPORT !== "true" ||
        context.config.ORBIT_SALES_ORDER_REVIEW !== "true")) return false;
    if (definition.id === "commerce.prices" && context.config.ORBIT_COMMERCE_CHANNEL_PRICING !== "true") return false;
    if ((definition.id === "commerce.category-mappings" || definition.id === "commerce.attribute-mappings") &&
      context.config.ORBIT_COMMERCE_CHANNEL_CONTENT !== "true") return false;
    if ((definition === commerceWorklistStudioTables.clarifications || definition.id === "commerce.order-imports") &&
      (context.config.ORBIT_COMMERCE_ORDER_IMPORT !== "true" || context.config.ORBIT_SALES_ORDER_REVIEW !== "true")) return false;

    if (supplierTables.has(definition)) return ORBIT_STUDIO_SUPPLIERS === "true";
    if (
      definition === salesOrderListTable ||
      definition === salesOfferListTable ||
      definition === salesOrderConfirmationTable ||
      definition === salesDeliveryListTable ||
      definition === salesBacklogTable ||
      definition === salesCockpitTable ||
      definition === salesInvoiceListTable
    )
      return ORBIT_STUDIO_SALES_WORKSPACES === "true";
    if (definition === dispatchListTable) return ORBIT_SALES_DISPATCH_WORKSPACE === "true";
    if (definition === logisticsReturnListTable) return ORBIT_STUDIO_RETURNS === "true";
    if (definition === customerListTable) return ORBIT_STUDIO_CUSTOMERS === "true";
    if (childTables.has(definition)) return ORBIT_STUDIO_PARTNER_FULL === "true";
    return ORBIT_STUDIO_TABLES === "true" ||
      (definition === partnerListTable && ORBIT_STUDIO_PARTNER_FULL === "true");
  }).map((definition) => {
    if (formKeys.has(definition.viewKey))
      throw new Error(`Studio table key collides with a form: ${definition.viewKey}`);
    const owner = modules.find((module) => module.id === definition.module);
    const runtimeRead = owner?.permissions.find(({ key }) => key === definition.permission);
    const runtimeWrite = owner?.permissions.find(({ key }) => key === definition.writePermission);
    if (!runtimeRead || !runtimeWrite)
      throw new Error(`Unregistered Studio table permissions: ${definition.id}`);
    return { definition, runtimeRead, runtimeWrite };
  });
  registerStudioRoutes(context, forms);
  registerStudioTableRoutes(context, tables);
  registerStudioDashboardRoutes(context);
  registerStudioProfileAdminRoutes(context, studioProfileCatalog(forms, tables, context.config));
  registerStudioProfileRuntimeRoutes(context);
};

/**
 * Validates the registry and registers every module's contributions with
 * the platform. The API, the worker and the test setup call it at startup.
 */
export function registerModules(): ValidatedRegistry {
  bindPackTaskPublisher(publishPackTask);
  const packPrint: PackPrintPort = {
    requireDocumentOutput, acknowledgePrint, claimDevicePrint, inspectDevicePrint, hasStationPrintWork, listStationPrintStatus,
    queuePrint, readPrintPdf, renewDevicePrint, reprint, wakePrintedRuns,
  };
  bindPackPrint(packPrint);
  const registry = moduleRegistry();
  const platform = { ...platformContributions, routes: applicationPlatformRoutes };
  registerContributions(registry, platform, {
    "crm": crmContributions,
    "sales": salesContributions,
    "inventory": inventoryContributions,
    "purchasing": purchasingContributions,
    representatives: representativesContributions,
    commerce: commerceContributions,
    "logistics": logisticsContributions,
    "contracts": contractsContributions,
    "customer-portal": customer_portalContributions,
    "hr": hrContributions,
    "assets": assetsContributions,
    "quality": qualityContributions,
    "collaboration": collaborationContributions,
    knowledge: knowledgeContributions,
    marketing: marketingContributions,
    support: supportContributions,
    finance: financeContributions,
    work: workContributions,
    issues: issuesContributions,
    social: socialContributions,
    webmail: webmailContributions,
    ads: adsContributions,
    cms: cmsContributions,
    seo: seoContributions,
    analytics: analyticsContributions,
    ...Object.fromEntries(
      testModules.map((m) => [m.module.id, m.contributions]),
    ),
  });
  return registry;
}
