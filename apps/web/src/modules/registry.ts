import dynamic from "next/dynamic";
import { createElement } from "react";
import { installedModuleDefinitions, moduleDefinition } from "../../../../packages/module-contracts/src/catalog";
import type { WebModule } from "@/platform/shell/types";
import { Loading } from "@/components/ui/primitives";
import { crmWeb } from "./crm/manifest";
import { salesWeb } from "./sales/manifest";
import { SalesWorkProvider } from "./sales/work-tabs";
import { inventoryWeb } from "./inventory/manifest";
import { SalesArticleCreateDialog } from "./inventory/sales-article-creation";
import { purchasingWeb } from "./purchasing/manifest";
import { commerceWeb } from "./commerce/manifest";
import { logisticsWeb } from "./logistics/manifest";
import { packtischWeb } from "./packtisch/manifest";
import { contractsWeb } from "./contracts/manifest";
import { customer_portalWeb } from "./customer-portal/manifest";
import { hrWeb } from "./hr/manifest";
import { assetsWeb } from "./assets/manifest";
import { qualityWeb } from "./quality/manifest";
import { collaborationWeb } from "./collaboration/manifest";
import {
  Activity,
  Bot,
  CircleCheck,
  HardDrive,
  Home,
  LayoutDashboard,
  Link2,
  MessageCircle,
  ScrollText,
  Settings,
} from "lucide-react";
import { usd } from "@/lib/api";
import { labels } from "@/lib/i18n";
import type {
  AttentionRenderer,
  Label,
  WebRegistry,
} from "@/platform/shell/types";
import { AreaDashboard } from "@/platform/dashboard/runtime";
import { Decisions } from "@/platform/shell/decisions";
import { StudioView } from "@/platform/studio/studio-view";
import { studioTitle } from "@/platform/studio/paths";
import { AgentsView } from "@/platform/agents/agents-view";
import { DrivePage } from "@/platform/drive/drive-page";
import { erpDashboard } from "../../../../packages/module-contracts/src/erp-navigation";
import { ErpDashboard } from "@/platform/erp/workspace";
import { erpDataTransfer } from "@/platform/erp/navigation";
import { ErpFavoritesWidget } from "@/platform/erp/favorites";
import { ProjectHome } from "@/platform/shell/home";
import { SystemStatusCard } from "@/platform/shell/system-status";
import { OrbitChat } from "@/components/chat";
import { Operations } from "@/components/management";
import { ConnectErrorView, ConnectView } from "@/platform/connect/connect-view";
import { AssistantPage } from "@/platform/assistant/assistant-page";
import { ActivityLog } from "@/platform/assistant/activity-log";
import {
  ConfirmEmailView,
  InviteView,
  ResetPasswordView,
} from "@/platform/account/token-pages";
import { ApprovalInbox } from "@/modules/marketing/work";
import { knowledgeWeb } from "./knowledge/manifest";
import { marketingWeb } from "./marketing/manifest";
import { supportWeb } from "./support/manifest";
import { financeWeb } from "./finance/manifest";
import { workWeb } from "./work/manifest";
import { issuesWeb } from "./issues/manifest";
import { socialWeb } from "./social/manifest";
import { webmailWeb } from "./webmail/manifest";
import { adsWeb } from "./ads/manifest";
import { cmsWeb } from "./cms/manifest";
import { analyticsWeb } from "./analytics/manifest";
import { seoWeb } from "./seo/manifest";
import { AdsDataDeletionView } from "./ads/data-deletion";
import { DataDeletionView } from "./social/data-deletion";

const DesignCatalog = dynamic(
  () => import("@/platform/design-catalog/design-catalog").then((module) => module.DesignCatalog),
);

// Composition root of the web app (ADR 0009 AD-13): the only place that knows
// both the platform pages and every module, like apps/api/src/modules/registry.ts
// on the server. The shell receives this registry and imports no module.

const label = (key: keyof typeof labels.en): Label => ({
  en: labels.en[key],
  de: labels.de[key],
});

const CHECK: Label = { en: "Check", de: "Prüfen" };

/** Texts of the platform's own attention items (UI restructure §4.2). */
const platformAttention: Readonly<Record<string, AttentionRenderer>> = {
  platform_worker_down: (_item, locale) =>
    locale === "de"
      ? {
          title: "Worker antwortet nicht",
          detail: "Jobs und Agentenläufe warten.",
          action: CHECK,
        }
      : {
          title: "Worker not responding",
          detail: "Jobs and agent runs are waiting.",
          action: CHECK,
        },
  platform_cost_unknown: (item, locale) => {
    const micros = item.params.micros;
    const amount = usd(typeof micros === "number" ? micros : null);
    return locale === "de"
      ? {
          title: `KI-Kosten unklar: ${amount}`,
          detail: "Reservierungen dieses Monats mit unklarem Ausgang.",
          action: CHECK,
        }
      : {
          title: `AI cost unclear: ${amount}`,
          detail: "Reservations this month with an unknown outcome.",
          action: CHECK,
        };
  },
  platform_provider_budget: (item, locale) => {
    const spent = usd(
      typeof item.params.spentMicros === "number"
        ? item.params.spentMicros
        : null,
    );
    const stop = usd(
      typeof item.params.stopMicros === "number"
        ? item.params.stopMicros
        : null,
    );
    const stopped = item.params.level === "stopped";
    // Each provider has its own budget since phase 3.4.
    const name = item.params.provider === "openai" ? "OpenAI" : "Claude";
    return locale === "de"
      ? {
          title: stopped
            ? `${name}-Budget erschöpft: ${spent} von ${stop}`
            : `${name}-Budget: ${spent} von ${stop} verbraucht`,
          detail: stopped
            ? `Keine weiteren ${name}-Aufrufe bis zum nächsten Abrechnungszeitraum oder bis das Budget angehoben wird.`
            : "Berechneter Verbrauch dieses Abrechnungszeitraums; der Guthabenstand wird nicht live abgeglichen.",
          action: { en: "Review", de: "Prüfen" },
        }
      : {
          title: stopped
            ? `${name} budget exhausted: ${spent} of ${stop}`
            : `${name} budget: ${spent} of ${stop} used`,
          detail: stopped
            ? `No further ${name} calls until the next billing period or a higher budget.`
            : "Orbit's calculated spend this billing period; the credit balance is not synchronized live.",
          action: { en: "Review", de: "Prüfen" },
        };
  },
  platform_spend_authority_expiring: (item, locale) => {
    const date = new Date(String(item.params.endAt)).toLocaleDateString(
      locale === "de" ? "de-DE" : "en-GB",
    );
    return {
      title:
        locale === "de"
          ? `KI-Ausgabenfreigabe läuft am ${date} ab`
          : `AI spending authority expires on ${date}`,
      action: { en: "Review", de: "Prüfen" },
    };
  },
  platform_action_request: (item, locale) => {
    const n = item.count ?? 1;
    return {
      title:
        locale === "de"
          ? `${n} ${n === 1 ? "Entscheidung wartet" : "Entscheidungen warten"} auf dich`
          : `${n} decision${n === 1 ? " waits" : "s wait"} for you`,
      action: { en: "Decide", de: "Entscheiden" },
    };
  },
};

export const webRegistry: WebRegistry = {
  projectContext: SalesWorkProvider,
  salesArticleCreation: SalesArticleCreateDialog,
  dispatchWorkspace: dynamic(
    () => import("./sales/dispatch-workspace").then(({ DispatchWorkspace }) => DispatchWorkspace),
    { loading: () => createElement(Loading) },
  ),
  deliveryShipmentWorkflow: dynamic(
    () => import("./logistics/delivery-shipment-workflow").then(({ DeliveryShipmentWorkflow }) => DeliveryShipmentWorkflow),
    { loading: () => createElement(Loading) },
  ),
  salesOrderQuick: dynamic(
    () => import("./sales/order-record").then(({ OrderRecordContent }) => OrderRecordContent),
    { loading: () => createElement(Loading) },
  ),
  partnerHistories: {
    commerce: dynamic(
      () => import("./commerce/partner-context").then(({ CommercePartnerContext }) => CommercePartnerContext),
      { loading: () => createElement(Loading) },
    ),
    sales: dynamic(
      () => import("./crm/partner-sales-history").then(({ PartnerSalesHistory }) => PartnerSalesHistory),
      { loading: () => createElement(Loading) },
    ),
    finance: dynamic(
      () => import("./crm/partner-finance-history").then(({ PartnerFinanceHistory }) => PartnerFinanceHistory),
      { loading: () => createElement(Loading) },
    ),
    logistics: dynamic(
      () => import("./crm/partner-logistics-history").then(({ PartnerLogisticsHistory }) => PartnerLogisticsHistory),
      { loading: () => createElement(Loading) },
    ),
    crmAudit: dynamic(
      () => import("./crm/partner-change-history").then(({ PartnerChangeHistory }) => PartnerChangeHistory),
      { loading: () => createElement(Loading) },
    ),
    purchasing: dynamic(
      () => import("./crm/partner-purchasing-history").then(({ PartnerPurchasingHistory }) => PartnerPurchasingHistory),
      { loading: () => createElement(Loading) },
    ),
  },
  platform: [
    {
      key: "area-dashboard",
      path: "dashboard",
      subpaths: true,
      title: { en: "Dashboard", de: "Dashboard" },
      component: AreaDashboard,
    },
    { key: "orbit-studio", path: "studio", subpaths: true, title: studioTitle, component: StudioView },
    {
      key: erpDashboard.routeKey,
      path: erpDashboard.path,
      component: ErpDashboard,
      navGroup: "project",
      nav: { label: erpDashboard.label, icon: LayoutDashboard, order: 0 },
    },
    {
      key: erpDataTransfer.routeKey,
      path: erpDataTransfer.path,
      title: erpDataTransfer.label,
      navKey: erpDashboard.routeKey,
      component: dynamic(
        () =>
          import("./erp-data-transfer/view").then(
            ({ ErpDataTransferView }) => ErpDataTransferView,
          ),
        { loading: () => createElement(Loading) },
      ),
    },
    {
      key: "home",
      path: "",
      component: ProjectHome,
      navGroup: "top",
      nav: {
        label: label("home"),
        icon: Home,
        order: 0,
        mobile: true,
        mobileRank: 0,
      },
    },
    {
      key: "chat",
      path: "assistant",
      component: OrbitChat,
      navGroup: "top",
      nav: {
        label: label("chat"),
        icon: MessageCircle,
        order: 20,
        mobile: true,
        mobileRank: 10,
      },
      legacyPaths: ["/chat"],
    },
    {
      // Configured agents (ADR 0021, WP1.8): a platform page, not a module.
      // The entry shows only while the agents API answers for the member
      // (flag on, owner or editor); the shell sets "agentPlatform".
      key: "agents",
      path: "agents",
      subpaths: true,
      component: AgentsView,
      navGroup: "top",
      nav: {
        feature: "agentPlatform",
        label: { en: "Agents", de: "Agenten" },
        icon: Bot,
        order: 30,
      },
    },
    {
      // Marketing's content approvals. Approval requests of every module
      // (ActionRequests) are the platform's "decisions" page below, which
      // needs no module (checked for ADR 0015, plan step 2.9).
      key: "approvals",
      path: "approvals",
      component: ApprovalInbox,
      requiresModule: "marketing",
      navGroup: "marketing",
      nav: {
        label: label("approvals"),
        icon: CircleCheck,
        order: 45,
        mobile: true,
        mobileRank: 30,
      },
      legacyPaths: ["/approvals"],
    },
    {
      key: "decisions",
      path: "decisions",
      component: Decisions,
      navGroup: "project",
      nav: {
        feature: "appDecisions",
        label: { en: "App approvals", de: "App-Freigaben" },
        icon: CircleCheck,
        order: 95,
      },
      legacyPaths: ["/decisions"],
    },
    {
      // No page since settings center row 5.4: the redirect resolves the old
      // address to the center. The entry stays for the route table.
      key: "connectors",
      path: "connectors",
      navGroup: "project",
      nav: { label: label("connectors"), icon: Link2, order: 100 },
      legacyPaths: ["/connectors"],
    },
    {
      // The project's Google Drive folder (design 2026-11-05 §5.2): listed
      // while Drive is set up; the shell sets "googleDrive".
      key: "drive",
      path: "drive",
      component: DrivePage,
      navGroup: "project",
      nav: {
        feature: "googleDrive",
        label: { en: "Google Drive", de: "Google Drive" },
        icon: HardDrive,
        order: 102,
      },
    },
    {
      // External work orders (MCP 2.0), formerly above Orbit Chat. The entry
      // shows while the server advertises "workOrders" (ORBIT_MCP_TASKS).
      key: "activity",
      path: "activity",
      component: ActivityLog,
      navGroup: "project",
      nav: {
        feature: "workOrders",
        label: { en: "Activity log", de: "Aktivitätslog" },
        icon: ScrollText,
        order: 105,
      },
    },
    {
      key: "operations",
      path: "operations",
      component: Operations,
      navGroup: "project",
      nav: { label: label("operations"), icon: Activity, order: 110 },
      legacyPaths: ["/operations"],
    },
    {
      // No page since settings center row 5.4 (see "connectors"); the entry is
      // the sidebar's one link to the center.
      key: "settings",
      path: "settings",
      navGroup: "project",
      nav: { label: label("settings"), icon: Settings, order: 120 },
      legacyPaths: ["/settings"],
    },
  ],
  attention: platformAttention,
  homeWidgets: [{
    id: erpDashboard.widgetId,
    feature: erpDashboard.widgetFeature,
    title: { en: "ERP quick access", de: "ERP-Schnellzugriff" },
    description: { en: "Your ERP favorites in this project.", de: "Deine ERP-Favoriten in diesem Projekt." },
    defaultSize: "wide",
    component: ErpFavoritesWidget,
  }, {
    id: "platform.system-status",
    title: label("systemStatus"),
    description: {
      en: "Worker, connections and AI costs that need checking.",
      de: "Worker, Verbindungen und KI-Kosten mit Prüfbedarf.",
    },
    defaultSize: "compact",
    defaultOrder: 100,
    component: SystemStatusCard,
  }],
  // The OAuth authorization of MCP clients (Track M, WP-M1): Better Auth sends
  // the browser here; the pages sit outside every project.
  standalone: [
    {
      key: "design-system",
      path: "design-system",
      component: DesignCatalog,
      title: { en: "Orbit Design System", de: "Orbit Design System" },
      session: "required",
    },
    {
      key: "connect",
      path: "connect",
      component: ConnectView,
      title: label("connectTitle"),
      session: "required",
    },
    {
      key: "connect-login",
      path: "connect/login",
      component: ConnectView,
      title: label("connectTitle"),
      session: "required",
      oauthLogin: true,
    },
    {
      key: "connect-error",
      path: "connect/error",
      component: ConnectErrorView,
      title: label("connectErrorTitle"),
      session: "none",
    },
    // The user's own account and the one-time link pages (ADR 0013).
    // The pages of "account" and "account/assistant" are sections of the
    // settings center; the redirect resolves these addresses.
    {
      key: "account",
      path: "account",
      title: label("accountTitle"),
      session: "required",
    },
    // The personal assistant (ADR 0022): its full page and "My context".
    // Both answer "not found" while /api/assistant is 404 (flag off).
    {
      key: "account-assistant",
      path: "account/assistant",
      title: { en: "My context", de: "Mein Kontext" },
      session: "required",
    },
    {
      key: "assistant",
      path: "assistant",
      component: AssistantPage,
      title: { en: "Orbit Assistant", de: "Orbit Assistant" },
      session: "required",
    },
    {
      key: "account-confirm-email",
      path: "account/confirm-email",
      component: ConfirmEmailView,
      title: label("confirmEmailTitle"),
      session: "required",
    },
    {
      key: "invite",
      path: "invite",
      component: InviteView,
      title: label("inviteTitle"),
      session: "none",
    },
    {
      key: "reset-password",
      path: "reset-password",
      component: ResetPasswordView,
      title: label("resetPasswordTitle"),
      session: "none",
    },
    // Meta links people here after a data-deletion request (ADR 0020); it
    // works without an Orbit account.
    {
      key: "data-deletion",
      path: "data-deletion",
      component: DataDeletionView,
      title: { en: "Data-deletion request", de: "Anfrage zur Datenlöschung" },
      session: "none",
    },
    // The same for the ads app's Meta login (ADR 0025).
    {
      key: "ads-data-deletion",
      path: "data-deletion/ads",
      component: AdsDataDeletionView,
      title: { en: "Data-deletion request", de: "Anfrage zur Datenlöschung" },
      session: "none",
    },
  ],
  // Same order as the server registry (apps/api/src/modules/registry.ts).
  modules: catalogWebModules([
    crmWeb,
    salesWeb,
    inventoryWeb,
    purchasingWeb,
    {
      id: "representatives",
      optIn: true,
      minAccess: "editor",
      views: [],
    },
    commerceWeb,
    logisticsWeb,
    packtischWeb,
    contractsWeb,
    customer_portalWeb,
    hrWeb,
    assetsWeb,
    qualityWeb,
    collaborationWeb,

    knowledgeWeb,
    marketingWeb,
    supportWeb,
    financeWeb,
    workWeb,
    issuesWeb,
    socialWeb,
    webmailWeb,
    adsWeb,
    cmsWeb,
    seoWeb,
    analyticsWeb,
  ]),
};

function catalogWebModules(
  implementations: readonly Omit<WebModule, "displayName" | "description">[],
): WebModule[] {
  return installedModuleDefinitions.map(definition => {
    const implementation = implementations.find(module => module.id === definition.id);
    if (!implementation) throw new Error(`Missing web module implementation: ${definition.id}`);
    return { ...implementation, displayName: definition.displayName, description: definition.description };
  });
}

/** Serializable UI projection of the same catalog; no separately maintained module list. */
export function registeredWebModuleManifests() {
  return webRegistry.modules.map(module => ({
    ...moduleDefinition(module.id),
    uiRoutes: module.views.map(({ key, path, title, nav }) => ({ key, path, title, navigation: nav ? { label: nav.label, order: nav.order, feature: nav.feature, planned: nav.planned } : null })),
    settings: (module.settings ?? []).map(section => section.tab.key),
  }));
}
