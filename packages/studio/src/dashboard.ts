import { commerceDashboardId, commerceDashboardWidgets } from "../../module-contracts/src/commerce-dashboard.ts";
import { z } from "zod";

export const MAX_DASHBOARD_WIDGETS = 100;
export const MAX_DASHBOARD_SECTIONS = 24;
export const dashboardWidths = [3, 4, 6, 8, 9, 12] as const;
const widths = z.literal(dashboardWidths);
const heights = z.enum(["compact", "tall"]);
const periods = z.enum(["1d", "7d", "28d", "90d", "custom"]);
const variants = z.enum(["line", "bar"]);
const metrics = z.enum([
  "visits",
  "pageviews",
  "confirmedConversions",
  "observedMicroConversions",
]);
const refreshIntervals = z.literal([0, 30, 300, 900]);
const stableId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
const title = z.string().trim().max(120);

const widgetConfig = z.strictObject({
  title: title.optional(),
  description: z.string().trim().max(240).optional(),
  period: periods.optional(),
  variant: variants.optional(),
  metric: metrics.optional(),
  filterMode: z.enum(["dashboard", "own"]).optional(),
  refreshSeconds: refreshIntervals.optional(),
  siteId: z.uuid().optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
});
const dashboardFilters = z.strictObject({
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  period: periods.optional(),
  metric: metrics.optional(),
});
const instance = z.strictObject({
  id: stableId,
  widgetId: stableId,
  width: widths,
  height: heights,
  config: widgetConfig,
});
const section = z.strictObject({
  id: stableId,
  title,
  collapsible: z.boolean(),
  widgets: z.array(instance).max(MAX_DASHBOARD_WIDGETS),
});
const dashboardLayout = z.strictObject({
  schemaVersion: z.literal(1),
  dashboardId: stableId,
  sections: z.array(section).max(MAX_DASHBOARD_SECTIONS),
  filters: dashboardFilters,
});

export type DashboardLayout = z.infer<typeof dashboardLayout>;
export type DashboardSection = z.infer<typeof section>;
export type DashboardWidgetInstance = z.infer<typeof instance>;
export type DashboardWidgetConfig = z.infer<typeof widgetConfig>;
export type DashboardFilters = z.infer<typeof dashboardFilters>;
export type DashboardWidth = z.infer<typeof widths>;
export type DashboardPersonalPolicy = {
  widgetPosition: boolean;
  widgetSize: boolean;
  widgetSelection: boolean;
  widgetConfig: boolean;
  dashboardSections: boolean;
  globalPlacement: boolean;
};

type Label = { en: string; de: string };
type Gate = {
  module: string;
  minAccess?: "editor" | "owner";
  permission?: string;
  feature?: string;
  erpTarget?: string;
};
type Category = "kpi" | "chart" | "list" | "navigation" | "status";

export type DashboardDefinition = Gate & {
  id: string;
  title: Label;
  description: Label;
  translationKey: string;
  area: string;
  routeKey: string;
  version: number;
  licensing: "module" | "project" | "erp-target";
  defaultWidgets: readonly string[];
  categories: readonly Category[];
  responsiveColumns: readonly [12, 6, 1];
  filters: boolean;
};

export type DashboardWidgetDefinition = Gate & {
  id: string;
  title: Label;
  description: Label;
  translationKey: string;
  icon: string;
  category: Category;
  dashboards: readonly string[];
  widths: readonly DashboardWidth[];
  defaultWidth: DashboardWidth;
  heights: readonly z.infer<typeof heights>[];
  defaultHeight: z.infer<typeof heights>;
  repeatable: boolean;
  defaultConfig?: Pick<DashboardWidgetConfig, "period" | "metric" | "variant">;
  periods: readonly z.infer<typeof periods>[];
  variants: readonly z.infer<typeof variants>[];
  metrics: readonly z.infer<typeof metrics>[];
  refreshIntervals: readonly z.infer<typeof refreshIntervals>[];
  routeKey: string;
  resourceSelector?: { path: string; label: Label };
  dashboardErpTargets?: Readonly<Record<string, string>>;
  dataSource: string;
  renderer: string;
  refresh: "shell" | "resource" | "navigation";
  version: number;
  status: "active" | "deprecated";
};

function dashboard(
  id: string,
  area: string,
  routeKey: string,
  title: Label,
  description: Label,
  defaultWidgets: readonly string[],
  gate: Gate,
  filters = false,
): DashboardDefinition {
  return {
    ...gate,
    id,
    area,
    routeKey,
    title,
    description,
    defaultWidgets,
    filters,
    translationKey: `dashboard.${id}`,
    version: 1,
    licensing:
      gate.erpTarget || id === "erp.overview"
        ? "erp-target"
        : gate.module === "platform"
          ? "project"
          : "module",
    categories: ["kpi", "chart", "list", "navigation", "status"],
    responsiveColumns: [12, 6, 1],
  };
}

const analyticsWidgets = [
  ["visitors", "kpi", "Visitors and sessions", "Besucher und Sitzungen"],
  ["pageviews", "kpi", "Page views", "Seitenaufrufe"],
  ["trend", "chart", "Visitor trend", "Besucherentwicklung"],
  ["active", "kpi", "Active visitors", "Aktive Besucher"],
  ["duration", "kpi", "Observed visit duration", "Beobachtete Besuchsdauer"],
  ["bounce", "kpi", "Bounce rate", "Absprungrate"],
  ["pages", "list", "Top pages", "Top-Seiten"],
  ["sources", "list", "Visitor sources", "Besucherquellen"],
  ["countries", "list", "Countries", "Länder"],
  ["devices", "list", "Devices", "Geräte"],
  ["conversions", "kpi", "Conversions", "Conversions"],
] as const;
export const analyticsDashboardWidgetIds = analyticsWidgets.map(
  ([id]) => `analytics.${id}`,
);

const seoWidgets = [
  [
    "organic-performance",
    "kpi",
    "Organic performance",
    "Organische Performance",
    "Aggregated Search Console clicks.",
    "Aggregierte Klicks aus der Search Console.",
    "seo-search-performance",
  ],
  [
    "conversions",
    "chart",
    "Conversion trends",
    "Conversion-Entwicklung",
    "Organic conversions and comparable prior periods.",
    "Organische Conversions und vergleichbare Vorzeiträume.",
    "seo-analytics",
  ],
  [
    "goals",
    "kpi",
    "SEO goals",
    "SEO-Ziele",
    "Count of active project and website goals.",
    "Anzahl aktiver Projekt- und Website-Ziele.",
    "seo-goals",
  ],
  [
    "keyword-opportunities",
    "list",
    "Top keyword opportunities",
    "Größte Keyword-Chancen",
    "Highest-scoring opportunities in the keyword inventory.",
    "Bestbewertete Chancen im Keyword-Bestand.",
    "seo-keyword-management",
  ],
  [
    "ranking-changes",
    "list",
    "Ranking changes",
    "Ranking-Veränderungen",
    "Changes in stored ranking observations.",
    "Veränderungen in gespeicherten Ranking-Beobachtungen.",
    "seo-rank-tracking",
  ],
  [
    "competitor-trends",
    "list",
    "Competitor trends",
    "Wettbewerber-Entwicklung",
    "Changes in stored competitor observations.",
    "Veränderungen in gespeicherten Wettbewerber-Beobachtungen.",
    "seo-competitors",
  ],
  [
    "content-pipeline",
    "list",
    "Content pipeline",
    "Content-Pipeline",
    "Versioned SEO briefs in editorial planning.",
    "Versionierte SEO-Briefings in der Redaktionsplanung.",
    "seo-content-strategy",
  ],
  [
    "open-measures",
    "list",
    "Open SEO measures",
    "Offene SEO-Maßnahmen",
    "Measures awaiting implementation.",
    "Maßnahmen vor der Umsetzung.",
    "seo-measures",
  ],
  [
    "completed-measures",
    "list",
    "Completed optimizations",
    "Abgeschlossene Optimierungen",
    "Implemented and evaluated optimization measures.",
    "Umgesetzte und ausgewertete Optimierungsmaßnahmen.",
    "seo-measures",
  ],
  [
    "technical-issues",
    "status",
    "Technical issues",
    "Technische Probleme",
    "Findings from the last technical audit.",
    "Befunde aus der letzten technischen Prüfung.",
    "seo-audits",
  ],
  [
    "data-freshness",
    "status",
    "Data freshness",
    "Datenaktualität",
    "Latest stored data and synchronization health.",
    "Aktuellster gespeicherter Datenstand und Synchronisation.",
    "seo-automation",
  ],
  [
    "provider-usage",
    "kpi",
    "Provider usage",
    "Provider-Verbrauch",
    "Recorded usage of SEO providers.",
    "Erfasster Verbrauch der SEO-Provider.",
    "seo-keyword-costs",
  ],
] as const;

export const seoDashboardWidgetIds = seoWidgets.map(([id]) => `seo.${id}`);

export const dashboardRegistry = [
  dashboard(
    "orbit.home",
    "home",
    "home",
    { en: "Project home", de: "Projektstartseite" },
    {
      en: "Personal work and project status.",
      de: "Persönliche Aufgaben und Projektstatus.",
    },
    [
      "work.overview",
      "webmail.inbox",
      "erp.favorites",
      "platform.system-status",
    ],
    { module: "platform" },
    true,
  ),
  dashboard(
    "erp.overview",
    "erp",
    "erp-dashboard",
    { en: "ERP dashboard", de: "ERP-Dashboard" },
    {
      en: "ERP favorites and operational summaries.",
      de: "ERP-Favoriten und operative Übersichten.",
    },
    [
      "erp.favorites",
      "purchasing.open-orders",
      "finance.overview",
      "inventory.stock-operations",
      "logistics.shipment-operations",
    ],
    { module: "platform", feature: "erpFavorites" },
  ),
  dashboard(
    commerceDashboardId,
    "erp",
    "dashboard-erp-commerce",
    { en: "E-commerce dashboard", de: "E-Commerce-Dashboard" },
    { en: "Operational commerce worklists.", de: "Operative E-Commerce-Arbeitslisten." },
    Object.keys(commerceDashboardWidgets).map(key => `commerce.${key}`),
    { module: "commerce", erpTarget: "commerce-overview", permission: "commerce.read", minAccess: "editor" },
  ),
  dashboard(
    "erp.inventory",
    "erp",
    "dashboard-erp-inventory",
    { en: "Inventory dashboard", de: "Lagerdashboard" },
    { en: "Quick access to stock.", de: "Schnellzugriff auf Lagerbestände." },
    ["inventory.stock-operations", "inventory.stock-access"],
    {
      module: "inventory",
      erpTarget: "stock-overview",
      permission: "inventory.read",
      minAccess: "editor",
    },
  ),
  dashboard(
    "erp.logistics",
    "erp",
    "dashboard-erp-logistics",
    { en: "Shipping dashboard", de: "Versanddashboard" },
    {
      en: "Current shipment and return workload.",
      de: "Aktuelle Sendungen und offene Retouren.",
    },
    ["logistics.shipment-operations"],
    {
      module: "logistics",
      erpTarget: "shipments",
      permission: "logistics.read",
      minAccess: "editor",
    },
  ),
  dashboard(
    "erp.purchasing",
    "erp",
    "dashboard-erp-purchasing",
    { en: "Purchasing dashboard", de: "Einkaufsdashboard" },
    {
      en: "Open purchase orders and their worklist.",
      de: "Offene Bestellungen und ihre Arbeitsliste.",
    },
    ["purchasing.open-orders"],
    {
      module: "purchasing",
      erpTarget: "purchase-orders-open",
      permission: "purchasing.prices.read",
    },
  ),
  dashboard(
    "marketing.overview",
    "marketing",
    "dashboard-marketing",
    { en: "Marketing dashboard", de: "Marketing-Dashboard" },
    {
      en: "Website activity and upcoming marketing work.",
      de: "Website-Aktivität und anstehende Marketingaufgaben.",
    },
    [
      "marketing.matomo",
      "marketing.overview",
      "social.upcoming",
      "cms.publishing",
      "ads.accounts",
    ],
    { module: "marketing" },
    true,
  ),
  dashboard(
    "analytics.overview",
    "marketing",
    "analytics-dashboard",
    { en: "Analytics dashboard", de: "Analytics-Dashboard" },
    {
      en: "Native website and app measurement with source and completeness.",
      de: "Native Website- und App-Messung mit Datenstand und Vollständigkeit.",
    },
    analyticsDashboardWidgetIds,
    { module: "analytics", permission: "analytics.read" },
    true,
  ),
  dashboard(
    "seo.overview",
    "marketing",
    "dashboard-seo",
    { en: "SEO dashboard", de: "SEO-Dashboard" },
    {
      en: "Organic visibility, goals, editorial planning and technical health.",
      de: "Organische Sichtbarkeit, Ziele, Redaktionsplanung und technischer Zustand.",
    },
    seoDashboardWidgetIds,
    { module: "seo", permission: "seo.read" },
    true,
  ),
  dashboard(
    "support.overview",
    "support",
    "dashboard-support",
    { en: "Support dashboard", de: "Support-Dashboard" },
    { en: "Tickets and service status.", de: "Tickets und Service-Status." },
    ["support.overview"],
    { module: "support", permission: "support.tickets.read" },
  ),
  dashboard(
    "work.overview",
    "work",
    "dashboard-work",
    { en: "Work dashboard", de: "Projektmanagement-Dashboard" },
    {
      en: "Assigned tasks and issues.",
      de: "Zugewiesene Aufgaben und Issues.",
    },
    ["work.overview", "issues.overview"],
    { module: "work", permission: "work.read" },
  ),
  dashboard(
    "communication.overview",
    "communication",
    "dashboard-communication",
    { en: "Communication dashboard", de: "Kommunikations-Dashboard" },
    { en: "Your authorized mailboxes.", de: "Deine freigegebenen Postfächer." },
    ["webmail.inbox", "webmail.mailboxes"],
    { module: "webmail" },
  ),
  dashboard(
    "finance.overview",
    "finance",
    "dashboard-finance",
    { en: "Finance dashboard", de: "Finanzdashboard" },
    {
      en: "Receipts and transactions in review.",
      de: "Belege und Buchungen in Prüfung.",
    },
    ["finance.overview"],
    { module: "finance", minAccess: "editor", permission: "finance.read" },
  ),
  dashboard(
    "knowledge.overview",
    "knowledge",
    "dashboard-knowledge",
    { en: "Knowledge dashboard", de: "Wissensdashboard" },
    {
      en: "Sources, verified facts and conflicts.",
      de: "Quellen, verifizierte Fakten und Konflikte.",
    },
    ["knowledge.overview"],
    { module: "knowledge" },
  ),
  dashboard(
    "system.overview",
    "system",
    "dashboard-system",
    { en: "System dashboard", de: "Systemdashboard" },
    {
      en: "Project infrastructure and integrations.",
      de: "Projektinfrastruktur und Integrationen.",
    },
    ["platform.system-status"],
    { module: "platform" },
  ),
] as const;

function widget(
  id: string,
  category: Category,
  title: Label,
  description: Label,
  dashboards: readonly string[],
  routeKey: string,
  dataSource: string,
  options: Partial<DashboardWidgetDefinition> = {},
): DashboardWidgetDefinition {
  return {
    id,
    module: id.split(".")[0]!,
    category,
    title,
    description,
    translationKey: `widget.${id}`,
    icon: category,
    dashboards,
    widths: dashboardWidths,
    defaultWidth: 3,
    heights: ["compact", "tall"],
    defaultHeight: "compact",
    repeatable: false,
    periods: [],
    variants: [],
    metrics: [],
    refreshIntervals: [],
    routeKey,
    dataSource,
    renderer: id,
    refresh: "resource",
    version: 1,
    status: "active",
    ...options,
  };
}

export const dashboardWidgetRegistry = [
  ...Object.entries(commerceDashboardWidgets).map(([key, definition]) => widget(
    `commerce.${key}`, key === "synchronization" || key === "connections" ? "status" : "kpi",
    definition.title,
    { en: "Observed Commerce data from this project.", de: "Beobachtete Commerce-Daten aus diesem Projekt." },
    [commerceDashboardId], definition.target, "Commerce workspace",
    { permission: "commerce.read", erpTarget: definition.target, feature: "feature" in definition ? definition.feature : undefined },
  )),

  ...analyticsWidgets.map(([id, category, en, de]) =>
    widget(
      `analytics.${id}`,
      category,
      { en, de },
      {
        en: "Observed native Analytics facts; unavailable measurements stay unavailable.",
        de: "Beobachtete native Analytics-Daten; nicht messbare Werte bleiben als solche erkennbar.",
      },
      ["orbit.home", "analytics.overview"],
      id === "conversions" ? "analytics-conversions" : "analytics-dashboard",
      "Orbit Native Analytics",
      {
        permission: "analytics.read",
        repeatable: true,
        version: 2,
        defaultWidth: category === "kpi" ? 3 : 6,
        periods: ["1d", "7d", "28d", "90d", "custom"],
        refreshIntervals: id === "active" ? [0, 30, 300, 900] : [0, 300, 900],
        defaultConfig: { period: "28d" },
        metrics:
          id === "conversions"
            ? ["confirmedConversions", "observedMicroConversions"]
            : [],
        resourceSelector: {
          path: "/projects/{projectId}/analytics/sites",
          label: { en: "Website or app", de: "Website oder App" },
        },
      },
    ),
  ),
  ...seoWidgets.map(
    ([id, category, en, de, enDescription, deDescription, routeKey]) =>
      widget(
        `seo.${id}`,
        category,
        { en, de },
        { en: enDescription, de: deDescription },
        ["orbit.home", "seo.overview"],
        routeKey,
        "SEO strategy dashboard, stored website data",
        {
          permission: id === "provider-usage" ? "seo.manage" : "seo.read",
          defaultWidth: category === "chart" ? 6 : 3,
          periods:
            id === "organic-performance" || id === "conversions"
              ? ["7d", "28d"]
              : [],
          refreshIntervals: [0, 300, 900],
        },
      ),
  ),
  widget(
    "work.overview",
    "list",
    { en: "My tasks", de: "Meine Aufgaben" },
    { en: "Tasks assigned to you.", de: "Deine zugewiesenen Aufgaben." },
    ["orbit.home", "work.overview"],
    "work-my",
    "Work task summary",
    { permission: "work.read" },
  ),
  widget(
    "issues.overview",
    "kpi",
    { en: "Issues", de: "Issues" },
    {
      en: "Open issues and the triage queue.",
      de: "Offene Issues und Triage.",
    },
    ["orbit.home", "work.overview"],
    "issues",
    "Issues summary",
    { permission: "issues.read" },
  ),
  widget(
    "support.overview",
    "kpi",
    { en: "Support", de: "Support" },
    {
      en: "Open tickets and SLA status.",
      de: "Offene Tickets und SLA-Status.",
    },
    ["orbit.home", "support.overview"],
    "support-tickets",
    "Support summary",
    { permission: "support.tickets.read" },
  ),
  widget(
    "marketing.overview",
    "kpi",
    { en: "Marketing", de: "Marketing" },
    {
      en: "Upcoming posts, missions and approvals.",
      de: "Anstehende Beiträge, Missionen und Freigaben.",
    },
    ["orbit.home", "marketing.overview"],
    "marketing-overview",
    "Marketing collections",
  ),
  widget(
    "knowledge.overview",
    "status",
    { en: "Knowledge", de: "Wissen" },
    {
      en: "Sources, verified facts and conflicts.",
      de: "Quellen, verifizierte Fakten und Konflikte.",
    },
    ["orbit.home", "knowledge.overview"],
    "knowledge",
    "Knowledge collections",
  ),
  widget(
    "finance.overview",
    "kpi",
    { en: "Finance", de: "Finanzen" },
    {
      en: "Receipts and transactions that need review.",
      de: "Belege und Buchungen mit Prüfbedarf.",
    },
    ["orbit.home", "finance.overview", "erp.overview"],
    "finance.review",
    "Finance summary",
    {
      minAccess: "editor",
      permission: "finance.read",
      dashboardErpTargets: { "erp.overview": "invoice-payments" },
    },
  ),
  widget(
    "social.upcoming",
    "list",
    { en: "Scheduled social posts", de: "Geplante Social-Beiträge" },
    {
      en: "Next posts on the project calendar.",
      de: "Die nächsten Beiträge im Projektkalender.",
    },
    ["orbit.home", "marketing.overview"],
    "social.calendar",
    "Social calendar",
  ),
  widget(
    "webmail.mailboxes",
    "status",
    { en: "Shared mailboxes", de: "Freigegebene Postfächer" },
    {
      en: "Mailboxes shared with you.",
      de: "Für dich freigegebene Postfächer.",
    },
    ["orbit.home", "communication.overview"],
    "webmail",
    "Authorized Webmail mailboxes",
  ),
  widget(
    "webmail.inbox",
    "list",
    { en: "Email inbox", de: "E-Mail-Posteingang" },
    {
      en: "Unread count and recent mail.",
      de: "Ungelesene und neueste E-Mails.",
    },
    ["orbit.home", "communication.overview"],
    "webmail",
    "Webmail unread and inbox summary",
    { defaultWidth: 6 },
  ),
  widget(
    "ads.accounts",
    "status",
    { en: "Ad accounts", de: "Werbekonten" },
    {
      en: "Linked ad accounts and their status.",
      de: "Verknüpfte Werbekonten und ihr Status.",
    },
    ["orbit.home", "marketing.overview"],
    "ads.accounts",
    "Ads account summary",
    { minAccess: "editor", permission: "ads.read" },
  ),
  widget(
    "cms.publishing",
    "kpi",
    { en: "Content and publishing", de: "Inhalte und Veröffentlichungen" },
    {
      en: "Drafts, pending approvals and scheduled publications.",
      de: "Entwürfe, offene Freigaben und geplante Veröffentlichungen.",
    },
    ["orbit.home", "marketing.overview"],
    "cms.entries",
    "CMS publishing summary",
  ),
  widget(
    "erp.favorites",
    "navigation",
    { en: "ERP quick access", de: "ERP-Schnellzugriff" },
    {
      en: "Your ERP favorites in this project.",
      de: "Deine ERP-Favoriten in diesem Projekt.",
    },
    ["orbit.home", "erp.overview"],
    "erp-dashboard",
    "ERP favorites",
    {
      module: "platform",
      feature: "erpFavorites",
      defaultWidth: 6,
      refresh: "shell",
    },
  ),
  widget(
    "platform.system-status",
    "status",
    { en: "System status", de: "Systemstatus" },
    {
      en: "Worker, connections and AI costs that need checking.",
      de: "Worker, Verbindungen und KI-Kosten mit Prüfbedarf.",
    },
    ["orbit.home", "system.overview"],
    "operations",
    "Project attention and connections",
    { refresh: "shell" },
  ),
  widget(
    "marketing.matomo",
    "chart",
    { en: "Website activity", de: "Website-Aktivität" },
    {
      en: "Daily visits or page views from stored Matomo reports.",
      de: "Tägliche Besuche oder Seitenaufrufe aus gespeicherten Matomo-Berichten.",
    },
    ["orbit.home", "marketing.overview"],
    "analytics",
    "Marketing Matomo trend",
    {
      repeatable: true,
      defaultWidth: 6,
      defaultConfig: { period: "28d", metric: "visits", variant: "line" },
      periods: ["7d", "28d"],
      variants: ["line", "bar"],
      metrics: ["visits", "pageviews"],
      refreshIntervals: [0, 300, 900],
    },
  ),
  widget(
    "purchasing.open-orders",
    "list",
    { en: "Open purchase orders", de: "Offene Bestellungen" },
    {
      en: "Recently created open purchase orders.",
      de: "Zuletzt erstellte offene Bestellungen.",
    },
    ["orbit.home", "erp.overview", "erp.purchasing"],
    "purchasing-orders",
    "Purchasing order worklist",
    {
      permission: "purchasing.prices.read",
      erpTarget: "purchase-orders-open",
      defaultWidth: 6,
      refreshIntervals: [0, 300, 900],
    },
  ),
  widget(
    "inventory.stock-access",
    "navigation",
    { en: "Stock overview", de: "Bestandsübersicht" },
    {
      en: "Open the authorized stock overview.",
      de: "Die berechtigte Bestandsübersicht öffnen.",
    },
    ["orbit.home", "erp.inventory", "erp.overview"],
    "inventory",
    "Registered ERP stock target",
    {
      permission: "inventory.read",
      erpTarget: "stock-overview",
      minAccess: "editor",
      refresh: "navigation",
    },
  ),
  widget(
    "inventory.stock-operations",
    "list",
    { en: "Stock operations", de: "Lagerbetrieb" },
    {
      en: "Active warehouses and stocked, reserved and blocked positions.",
      de: "Aktive Lager sowie belegte, reservierte und gesperrte Positionen.",
    },
    ["orbit.home", "erp.inventory", "erp.overview"],
    "inventory",
    "Inventory warehouse and stock position summary",
    {
      permission: "inventory.read",
      erpTarget: "stock-overview",
      minAccess: "editor",
      defaultWidth: 6,
      refreshIntervals: [0, 300, 900],
    },
  ),
  widget(
    "logistics.shipment-operations",
    "list",
    { en: "Shipment operations", de: "Versandbetrieb" },
    {
      en: "Shipments awaiting dispatch, shipments in transit and open returns.",
      de: "Sendungen vor Versand, Sendungen unterwegs und offene Retouren.",
    },
    ["orbit.home", "erp.logistics", "erp.overview"],
    "logistics",
    "Logistics shipment and return worklists",
    {
      permission: "logistics.read",
      erpTarget: "shipments",
      minAccess: "editor",
      defaultWidth: 6,
      refreshIntervals: [0, 300, 900],
    },
  ),
] as const;

const dashboardsById = new Map(
  dashboardRegistry.map((item) => [item.id, item]),
);
const widgetsById = new Map(
  dashboardWidgetRegistry.map((item) => [item.id, item]),
);
export const getDashboard = (id: string) => dashboardsById.get(id);
export const getDashboardWidget = (id: string) => widgetsById.get(id);

export function createDashboardInstance(
  definition: DashboardWidgetDefinition,
  id: string,
): DashboardWidgetInstance {
  return {
    id,
    widgetId: definition.id,
    width: definition.defaultWidth,
    height: definition.defaultHeight,
    config: {},
  };
}

export function standardDashboardLayout(id: string): DashboardLayout {
  const definition = getDashboard(id);
  return {
    schemaVersion: 1,
    dashboardId: id,
    filters: {},
    sections: [
      {
        id: "main",
        title: "",
        collapsible: false,
        widgets: (definition?.defaultWidgets ?? []).map((key) =>
          createDashboardInstance(widgetsById.get(key)!, key),
        ),
      },
    ],
  };
}

export function migrateHomeDashboard(
  entries: readonly { id: string; size: "compact" | "wide" }[] | null,
): DashboardLayout | null {
  if (entries === null) return null;
  return {
    schemaVersion: 1,
    dashboardId: "orbit.home",
    filters: {},
    sections: [
      {
        id: "main",
        title: "",
        collapsible: false,
        widgets: entries.map(({ id, size }) => ({
          id,
          widgetId: id,
          width: size === "compact" ? 3 : 6,
          height: "compact",
          config: {},
        })),
      },
    ],
  };
}

export function dashboardWidgetFilters(
  instance: DashboardWidgetInstance,
  filters: DashboardFilters,
): DashboardFilters {
  const definition = getDashboardWidget(instance.widgetId);
  const own = instance.config.filterMode === "own";
  const period = (!own && filters.period) || instance.config.period;
  const metric = (!own && filters.metric) || instance.config.metric;
  const dates = !own && filters.period === "custom" ? filters : instance.config;
  return {
    ...(period && definition?.periods.includes(period) ? { period } : {}),
    ...(metric && definition?.metrics.includes(metric) ? { metric } : {}),
    ...(period === "custom" && definition?.periods.includes("custom")
      ? { startDate: dates.startDate, endDate: dates.endDate }
      : {}),
  };
}

export function validateDashboardLayout(
  id: string,
  input: unknown,
  mode: "publish" | "stored" = "publish",
):
  | { ok: true; layout: DashboardLayout }
  | { ok: false; issues: { path: string; message: string }[] } {
  const definition = getDashboard(id);
  const parsed = dashboardLayout.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    };
  const layout = parsed.data;
  const issues: { path: string; message: string }[] = [];
  if (!definition || layout.dashboardId !== id)
    issues.push({
      path: "dashboardId",
      message: "Unknown or mismatched dashboard",
    });
  if (!definition?.filters && Object.keys(layout.filters).length)
    issues.push({ path: "filters", message: "Dashboard filters unavailable" });
  const checkDates = (
    value: { period?: string; startDate?: string; endDate?: string },
    path: string,
  ) => {
    if (value.period !== "custom") {
      if (value.startDate || value.endDate)
        issues.push({ path, message: "Dates require custom period" });
      return;
    }
    if (
      !value.startDate ||
      !value.endDate ||
      value.startDate > value.endDate ||
      Date.parse(value.endDate) - Date.parse(value.startDate) > 365 * 86400000
    )
      issues.push({
        path,
        message: "Custom period requires an ordered range of at most 366 days",
      });
  };
  checkDates(layout.filters, "filters");
  const sections = new Set<string>();
  const instances = new Set<string>();
  const used = new Set<string>();
  let count = 0;
  layout.sections.forEach((group, sectionIndex) => {
    const groupPath = `sections.${sectionIndex}`;
    if (sections.has(group.id))
      issues.push({ path: groupPath, message: "Duplicate section ID" });
    sections.add(group.id);
    group.widgets.forEach((entry, index) => {
      count++;
      const path = `${groupPath}.widgets.${index}`;
      const widget = getDashboardWidget(entry.widgetId);
      if (instances.has(entry.id))
        issues.push({ path, message: "Duplicate widget instance ID" });
      instances.add(entry.id);
      if (!widget?.repeatable && used.has(entry.widgetId))
        issues.push({ path, message: "Widget cannot be repeated" });
      used.add(entry.widgetId);
      if (
        !widget ||
        widget.status !== "active" ||
        !widget.dashboards.includes(id)
      ) {
        if (mode === "publish")
          issues.push({
            path,
            message: "Widget unavailable for this dashboard",
          });
        return;
      }
      const { config } = entry;
      checkDates(config, `${path}.config`);
      if (config.siteId && !widget.resourceSelector)
        issues.push({ path, message: "Resource selection unavailable" });
      if (
        !widget.widths.includes(entry.width) ||
        !widget.heights.includes(entry.height)
      )
        issues.push({ path, message: "Unsupported widget size" });
      if (
        (config.period && !widget.periods.includes(config.period)) ||
        (config.variant && !widget.variants.includes(config.variant)) ||
        (config.metric && !widget.metrics.includes(config.metric)) ||
        (config.filterMode &&
          !widget.periods.length &&
          !widget.metrics.length) ||
        (config.refreshSeconds !== undefined &&
          !widget.refreshIntervals.includes(config.refreshSeconds))
      )
        issues.push({ path, message: "Unsupported widget setting" });
    });
  });
  if (count > MAX_DASHBOARD_WIDGETS)
    issues.push({ path: "sections", message: "Widget limit exceeded" });
  return issues.length ? { ok: false, issues } : { ok: true, layout };
}
