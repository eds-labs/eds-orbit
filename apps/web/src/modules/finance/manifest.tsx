import { ShippingView, CustomerAccessView } from "./shipping";
import { SalesView } from "./sales";
import { ContractsView } from "./contracts";
import {
  BookOpen,
  ContactRound,
  ChartColumn,
  ClipboardCheck,
  Landmark,
  Receipt,
  Repeat,
} from "lucide-react";
import { labels } from "@/lib/i18n";
import type { Label, WebModule } from "@/platform/shell/types";
import { financeAttention } from "./attention";
import { ClientRecords } from "./client-records";
import { FinanceEntries } from "./entries";
import { FinanceHome } from "./home";
import { FinanceInvoices } from "./invoices";
import { FinanceOverview } from "./overview";
import { FinanceRecurring } from "./recurring";
import { FinanceReports } from "./reports";
import { FinanceReview } from "./review";
import { financeAiCeilings } from "./ai-ceiling";
import { financeSettings } from "./settings";

const label = (key: keyof typeof labels.en): Label => ({
  en: labels.en[key],
  de: labels.de[key],
});

/**
 * Finance in the web shell (spec §9). Opt-in: shown only where the server
 * lists the module as enabled (ORBIT_FINANCE and the project row).
 *
 * The overview, the review queue and the management pages (bookings,
 * invoices, recurring costs, reports). The invoices view's key
 * `finance.invoices` is the `navKey` of the server's attention items.
 */
export const financeWeb: WebModule = {
  id: "finance",
  optIn: true,
  // Finance data is sensitive (spec §8): viewers see nothing of it.
  minAccess: "editor",
  displayName: { en: "Finance", de: "Finanzen" },
  description: {
    en: "Receipts, bookings, invoices and reports.",
    de: "Belege, Buchungen, Rechnungen und Berichte.",
  },
  homeWidgets: [{
    id: "finance.overview",
    title: { en: "Finance", de: "Finanzen" },
    description: { en: "Receipts and transactions that need review.", de: "Belege und Buchungen mit Prüfbedarf." },
    defaultSize: "compact",
    defaultOrder: 25,
    component: FinanceHome,
  }],
  groupOrder: 40,
  settings: financeSettings,
  aiCeilings: financeAiCeilings,
  attention: financeAttention,
  views: [
    { key: "finance.shipping", path: "shipping", component: ShippingView, nav: { label: { de: "Versand und Retouren", en: "Shipping and returns" }, icon: Receipt, order: 18 } },
    { key: "finance.customer-access", path: "customer-access", component: CustomerAccessView, nav: { label: { de: "Kundenfreigaben", en: "Customer access" }, icon: ContactRound, order: 19 } },
    { key: "finance.sales", path: "sales", component: SalesView, nav: { label: { de: "Verkauf und Lager", en: "Sales and inventory" }, icon: Receipt, order: 16 } },
    { key: "finance.contracts", path: "contracts", component: ContractsView, nav: { label: { de: "Verträge und Lizenzen", en: "Contracts and licenses" }, icon: Repeat, order: 17 } },
    { key: "finance.clients", path: "clients", component: ClientRecords,
      nav: { label: { de: "Kundenakten", en: "Customer records" }, icon: ContactRound, order: 15 } },
    {
      key: "finance",
      path: "",
      component: FinanceOverview,
      nav: { label: label("overview"), icon: Landmark, order: 0 },
    },
    {
      key: "finance.review",
      path: "review",
      component: FinanceReview,
      nav: {
        label: label("financeReviewNav"),
        icon: ClipboardCheck,
        order: 10,
      },
    },
    {
      key: "finance.bookings",
      path: "bookings",
      component: FinanceEntries,
      nav: {
        label: label("financeBookingsNav"),
        icon: BookOpen,
        order: 20,
      },
    },
    {
      key: "finance.invoices",
      path: "invoices",
      component: FinanceInvoices,
      nav: {
        label: label("financeInvoicesNav"),
        icon: Receipt,
        order: 30,
      },
    },
    {
      key: "finance.recurring",
      path: "recurring",
      component: FinanceRecurring,
      nav: {
        label: label("financeRecurringNav"),
        icon: Repeat,
        order: 40,
      },
    },
    {
      key: "finance.reports",
      path: "reports",
      component: FinanceReports,
      nav: {
        label: label("financeReportsNav"),
        icon: ChartColumn,
        order: 50,
      },
    },
  ],
};
