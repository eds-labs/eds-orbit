import { Receipt, Tags, UsersRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { SalesView } from "./sales";
import { PricingWorkspace } from "./pricing-workspace";
import { SalesRecordView } from "./sales-record";
import { CustomerWorkspace } from "./customer-workspace";
import { SalesOrdersView } from "./order-workspace";
import { SalesOrderReviewRules } from "./order-review-rules";
import { SalesErpWorkflows } from "./erp-workflows/view";
import { SalesOffersView } from "./offer-workspace";
import { SalesDeliveriesView } from "./delivery-workspace";
import { SalesBacklogView } from "./backlog-workspace";
import { SalesInvoicesView } from "./invoice-workspace";
import { salesActionRequests } from "./action-requests";
import { salesProcessSettings } from "./process-settings";
import { salesDiscountApprovalSettings } from "./discount-approval-settings";
import { salesEmailTemplateSettingsSection } from "./document-email-template-settings";
export const salesWeb: WebModule = {
  id: "sales",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Sales", de: "Vertrieb" },
  description: { en: "Sales", de: "Vertrieb" },
  groupOrder: 42,
  actionRequests: salesActionRequests,
  settings: [...salesProcessSettings, salesDiscountApprovalSettings, salesEmailTemplateSettingsSection],
  views: [
    {
      key: "sales",
      path: "",
      component: SalesView,
      legacyPaths: ["/finance/sales"],
      nav: { label: { en: "Sales", de: "Vertrieb" }, icon: Receipt, order: 0 },
    },
    {
      key: "sales-offers",
      path: "offers",
      component: SalesOffersView,
      navKey: "sales",
      title: { en: "Offers", de: "Angebote" },
    },
    {
      key: "sales-orders",
      path: "orders",
      component: SalesOrdersView,
      navKey: "sales",
      title: { en: "Orders", de: "Aufträge" },
    },
    {
      key: "sales-order-review-rules",
      path: "order-review-rules",
      component: SalesOrderReviewRules,
      navKey: "sales",
      title: { en: "Order review rules", de: "Auftragsprüfung" },
    },
    {
      key: "sales-erp-workflows",
      path: "workflows",
      component: SalesErpWorkflows,
      navKey: "sales",
      title: { en: "Workflows", de: "Workflows" },
    },
    {
      key: "sales-deliveries",
      path: "deliveries",
      component: SalesDeliveriesView,
      navKey: "sales",
      title: { en: "Delivery notes", de: "Lieferscheine" },
    },
    {
      key: "sales-invoices",
      path: "invoices",
      component: SalesInvoicesView,
      navKey: "sales",
      title: { en: "Invoices", de: "Rechnungen" },
    },
    {
      key: "sales-backlog",
      path: "backlog",
      component: SalesBacklogView,
      navKey: "sales",
      title: { en: "Backlog", de: "Rückstände" },
    },
    {
      key: "sales-record",
      path: "record",
      component: SalesRecordView,
      navKey: "sales",
      title: { en: "Sales document", de: "Vertriebsbeleg" },
    },
    {
      key: "sales-customers",
      path: "customers",
      component: CustomerWorkspace,
      nav: {
        label: { en: "Customers", de: "Kunden" },
        icon: UsersRound,
        order: 1,
        workspace: { id: "customers-suppliers", order: 10 },
      },
    },
    {
      key: "sales-pricing",
      path: "pricing",
      component: PricingWorkspace,
      nav: { label: { en: "Pricing", de: "Preise" }, icon: Tags, order: 2 },
    },
  ],
};
