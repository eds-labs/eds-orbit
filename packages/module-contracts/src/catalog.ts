import { erpDashboard } from "./erp-navigation.ts";

/** Authoritative transport-neutral product definitions. No handlers, React or database imports. */
export const MODULE_GROUPS = {
  "sales-commerce": { en: "Sales and commerce", de: "Vertrieb und Handel" },
  "finance-contracts": { en: "Finance and contracts", de: "Finanzen und Verträge" },
  "people-operations": { en: "People and operations", de: "Personal und Betrieb" },
  "projects-collaboration": { en: "Projects and collaboration", de: "Projekte und Zusammenarbeit" },
  "marketing-communication": { en: "Marketing and communication", de: "Marketing und Kommunikation" },
  "knowledge-content": { en: "Knowledge and content", de: "Wissen und Inhalte" },
  "service-customers": { en: "Service and customers", de: "Service und Kunden" },
  "system-administration": { en: "System and administration", de: "System und Verwaltung" },
} as const;
export type ModuleGroup = keyof typeof MODULE_GROUPS;
/** Business areas organize navigation only; they never grant module access or licenses. */
export const BUSINESS_AREAS = {
  marketing: { en: "Marketing", de: "Marketing" },
  communication: { en: "Communication", de: "Kommunikation" },
  "support-service": { en: "Support & service", de: "Support & Service" },
  "erp-inventory": { en: "ERP & inventory", de: "ERP & Warenwirtschaft" },
  "finance-contracts": { en: "Finance & contracts", de: "Finanzen & Verträge" },
  "project-management": { en: "Project management", de: "Projektmanagement" },
  people: { en: "People", de: "Personal" },
  "operations-quality": { en: "Operations & quality", de: "Betrieb & Qualität" },
  "knowledge-documents": { en: "Knowledge & documents", de: "Wissen & Dokumente" },
  "ai-automation": { en: "AI & automation", de: "KI & Automatisierung" },
  system: { en: "System", de: "System" },
} as const;
export type BusinessAreaId = keyof typeof BUSINESS_AREAS;
type NavigationLabel = { en: string; de: string };

/** Module views can contribute to one business workspace without changing their ownership. */
export const BUSINESS_WORKSPACES = {
  "customers-suppliers": {
    area: "erp-inventory",
    order: 10,
    label: { en: "Customers & suppliers", de: "Kunden & Lieferanten" },
  },
} as const satisfies Readonly<Record<string, {
  area: BusinessAreaId; order: number; label: NavigationLabel;
}>>;
export type BusinessWorkspaceId = keyof typeof BUSINESS_WORKSPACES;
export type ModuleNavigation = {
  area: BusinessAreaId;
  order: number;
  /** Landing: one main entry plus the module's actual local views. Views: direct area entries. */
  mode: "landing" | "views";
  /** Main landing/root label; does not rename the technical module or a local overview. */
  label?: NavigationLabel;
  /** Qualified or clearer business-facing labels for specific direct entries. */
  viewLabels?: Readonly<Record<string, NavigationLabel>>;
};
/** Platform routes remain platform-owned even when presented inside a business area. */
export const PLATFORM_NAVIGATION: Readonly<Record<string, {
  area: BusinessAreaId | "top"; order: number; label: NavigationLabel;
}>> = {
  [erpDashboard.routeKey]: { area: "erp-inventory", order: 0, label: erpDashboard.label },
  home: { area: "top", order: 0, label: { en: "Overview", de: "Übersicht" } },
  chat: { area: "top", order: 10, label: { en: "Orbit Chat", de: "Orbit Chat" } },
  drive: { area: "knowledge-documents", order: 20, label: { en: "Google Drive", de: "Google Drive" } },
  agents: { area: "ai-automation", order: 10, label: { en: "Agents", de: "Agenten" } },
  decisions: { area: "ai-automation", order: 20, label: { en: "App approvals", de: "App-Freigaben" } },
  activity: { area: "ai-automation", order: 30, label: { en: "Activity log", de: "Aktivitätslog" } },
  settings: { area: "system", order: 10, label: { en: "Administration", de: "Verwaltung" } },
  operations: { area: "system", order: 20, label: { en: "Operations & diagnostics", de: "Betrieb & Diagnose" } },
};
export type ModuleDefinition = {
  id: string; version: string; displayName: {en: string; de: string};
  description: {en: string; de: string}; group: ModuleGroup; licensable: boolean;
  entitlementKey: string; dependsOn: readonly string[]; optionalIntegrations: readonly string[];
  status: "implemented" | "planned"; projectScoped: boolean;
  legacyModule?: string; installationFlag?: string;
  navigation: ModuleNavigation;
};
export const moduleCatalog: readonly ModuleDefinition[] = [
{
  "id": "analytics",
  "version": "0.1.0",
  "displayName": {
    "en": "Analytics",
    "de": "Analytics"
  },
  "description": {
    "en": "Native website and app analytics with independent tracking.",
    "de": "Native Website- und App-Analyse mit eigenständigem Tracking."
  },
  "group": "marketing-communication",
  "licensable": true,
  "entitlementKey": "module:analytics",
  "dependsOn": [],
  "optionalIntegrations": [
    "seo",
    "marketing",
    "cms",
    "social",
    "ads"
  ],
  "status": "implemented",
  "projectScoped": true,
  "installationFlag": "ORBIT_ANALYTICS",
  "navigation": {
    "area": "marketing",
    "order": 35,
    "mode": "landing",
    "label": {"en": "Analytics", "de": "Analytics"}
  }
},
  {
    "id": "crm",
    "navigation": {"area": "erp-inventory", "order": 10, "mode": "views"},
    "version": "1.0.0",
    "displayName": {
      "en": "CRM",
      "de": "CRM"
    },
    "description": {
      "en": "Business partners, contacts and released customer documents.",
      "de": "Geschäftspartner, Kontakte und freigegebene Kundendokumente."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:crm",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_CRM"
  },
  {
    "id": "sales",
    "navigation": {"area": "erp-inventory", "order": 20, "mode": "views", "label": {"en": "Sales", "de": "Vertrieb"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Sales",
      "de": "Vertrieb"
    },
    "description": {
      "en": "Offers, orders, fulfilment and issued invoices.",
      "de": "Angebote, Aufträge, Erfüllung und Ausgangsrechnungen."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:sales",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "inventory",
      "finance",
      "purchasing"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_SALES"
  },
  {
    "id": "finance",
    "navigation": {"area": "finance-contracts", "order": 10, "mode": "views", "viewLabels": {"finance.review": {"en": "Document review", "de": "Belegprüfung"}, "finance.recurring": {"en": "Recurring costs", "de": "Wiederkehrende Kosten"}}},
    "version": "1.0.0",
    "displayName": {
      "en": "Finance",
      "de": "Finanzen"
    },
    "description": {
      "en": "Accounting, payments, receivables and financial reports.",
      "de": "Buchhaltung, Zahlungen, Forderungen und Finanzberichte."
    },
    "group": "finance-contracts",
    "licensable": true,
    "entitlementKey": "module:finance",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "contracts"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_FINANCE"
  },
  {
    "id": "inventory",
    "navigation": {"area": "erp-inventory", "order": 30, "mode": "views", "label": {"en": "Items & stock", "de": "Artikel & Lager"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Inventory",
      "de": "Warenwirtschaft"
    },
    "description": {
      "en": "Items, stock, reservations and inventory movements.",
      "de": "Artikel, Bestände, Reservierungen und Lagerbewegungen."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:inventory",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_INVENTORY"
  },
  {
    "id": "purchasing",
    "navigation": {"area": "erp-inventory", "order": 35, "mode": "views"},
    "version": "1.0.0",
    "displayName": {
      "en": "Purchasing",
      "de": "Einkauf"
    },
    "description": {
      "en": "Supplier profiles, groups and article sources.",
      "de": "Lieferantenprofile, Gruppen und Bezugsquellen."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:purchasing",
    "dependsOn": [],
    "optionalIntegrations": ["inventory", "crm", "contracts"],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_PURCHASING"
  },
  {
    "id": "logistics",
    "navigation": {"area": "erp-inventory", "order": 40, "mode": "views", "label": {"en": "Shipping & returns", "de": "Versand & Retouren"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Logistics",
      "de": "Logistik"
    },
    "description": {
      "en": "Shipments, labels, tracking and logistical returns.",
      "de": "Versand, Labels, Tracking und logistische Retouren."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:logistics",
    "dependsOn": [],
    "optionalIntegrations": [
      "sales",
      "inventory",
      "crm"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_LOGISTICS"
  },
  {
    "id": "contracts",
    "navigation": {"area": "finance-contracts", "order": 20, "mode": "views", "label": {"en": "Contracts & licenses", "de": "Verträge & Lizenzen"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Contracts",
      "de": "Verträge"
    },
    "description": {
      "en": "Commercial contracts, subscriptions and managed license seats.",
      "de": "Geschäftsverträge, Abonnements und verwaltete Lizenzbestände."
    },
    "group": "finance-contracts",
    "licensable": true,
    "entitlementKey": "module:contracts",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "finance"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_CONTRACTS"
  },
  {
    "id": "hr",
    "navigation": {"area": "people", "order": 10, "mode": "views", "label": {"en": "Employees & time tracking", "de": "Mitarbeiter & Zeiterfassung"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Human resources",
      "de": "Personal"
    },
    "description": {
      "en": "Employees, attendance, absences and approved corrections.",
      "de": "Mitarbeiter, Anwesenheit, Abwesenheiten und genehmigte Korrekturen."
    },
    "group": "people-operations",
    "licensable": true,
    "entitlementKey": "module:hr",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "work",
    "installationFlag": "ORBIT_HR"
  },
  {
    "id": "assets",
    "navigation": {"area": "operations-quality", "order": 10, "mode": "views", "label": {"en": "Equipment", "de": "Betriebsmittel"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Assets",
      "de": "Betriebsmittel"
    },
    "description": {
      "en": "Equipment, custody, returns and maintenance.",
      "de": "Geräte, Ausgabe, Rückgabe und Wartung."
    },
    "group": "people-operations",
    "licensable": true,
    "entitlementKey": "module:assets",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "work",
    "installationFlag": "ORBIT_ASSETS"
  },
  {
    "id": "quality",
    "navigation": {"area": "operations-quality", "order": 20, "mode": "views", "label": {"en": "Quality management", "de": "Qualitätsmanagement"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Quality",
      "de": "Qualität"
    },
    "description": {
      "en": "Instructions, inspections and corrective measures.",
      "de": "Arbeitsanweisungen, Prüfungen und Korrekturmaßnahmen."
    },
    "group": "people-operations",
    "licensable": true,
    "entitlementKey": "module:quality",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "work"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "work",
    "installationFlag": "ORBIT_QUALITY"
  },
  {
    "id": "work",
    "navigation": {"area": "project-management", "order": 10, "mode": "views"},
    "version": "1.0.0",
    "displayName": {
      "en": "Project management",
      "de": "Projektmanagement"
    },
    "description": {
      "en": "Initiatives, tasks, milestones and project time allocations.",
      "de": "Vorhaben, Aufgaben, Meilensteine und Projektzeitzuordnung."
    },
    "group": "projects-collaboration",
    "licensable": true,
    "entitlementKey": "module:work",
    "dependsOn": [],
    "optionalIntegrations": [
      "hr",
      "crm"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_WORK"
  },
  {
    "id": "collaboration",
    "navigation": {"area": "communication", "order": 20, "mode": "views", "label": {"en": "Collaboration", "de": "Zusammenarbeit"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Collaboration",
      "de": "Zusammenarbeit"
    },
    "description": {
      "en": "Meetings, team chat and shared collaboration.",
      "de": "Meetings, Teamchat und Zusammenarbeit."
    },
    "group": "projects-collaboration",
    "licensable": true,
    "entitlementKey": "module:collaboration",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "work"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "work",
    "installationFlag": "ORBIT_COLLABORATION"
  },
  {
    "id": "customer-portal",
    "navigation": {"area": "support-service", "order": 20, "mode": "views", "label": {"en": "Customer portal", "de": "Kundenportal"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Customer portal",
      "de": "Kundenportal"
    },
    "description": {
      "en": "External access to explicitly released customer objects.",
      "de": "Externer Zugriff auf ausdrücklich freigegebene Kundenobjekte."
    },
    "group": "service-customers",
    "licensable": true,
    "entitlementKey": "module:customer-portal",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "sales",
      "logistics"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_CUSTOMER_PORTAL"
  },
  {
    "id": "marketing",
    "navigation": {"area": "marketing", "order": 10, "mode": "landing", "label": {"en": "Marketing management", "de": "Marketingsteuerung"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Marketing",
      "de": "Marketing"
    },
    "description": {
      "en": "Campaigns, content workflows and analytics.",
      "de": "Kampagnen, Inhaltsabläufe und Analysen."
    },
    "group": "marketing-communication",
    "licensable": true,
    "entitlementKey": "module:marketing",
    "dependsOn": [
      "knowledge"
    ],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_MARKETING"
  },
  {
    "id": "social",
    "navigation": {"area": "marketing", "order": 20, "mode": "landing", "label": {"en": "Social media", "de": "Social Media"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Social media",
      "de": "Social Media"
    },
    "description": {
      "en": "Social accounts and native publishing.",
      "de": "Social-Media-Konten und Veröffentlichung."
    },
    "group": "marketing-communication",
    "licensable": true,
    "entitlementKey": "module:social",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_SOCIAL"
  },
  {
    "id": "ads",
    "navigation": {"area": "marketing", "order": 30, "mode": "landing", "label": {"en": "Advertising", "de": "Werbung"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Ads",
      "de": "Werbung"
    },
    "description": {
      "en": "Advertising accounts and provider integrations.",
      "de": "Werbekonten und Anbieteranbindungen."
    },
    "group": "marketing-communication",
    "licensable": true,
    "entitlementKey": "module:ads",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_ADS"
  },
  {
    "id": "webmail",
    "navigation": {"area": "communication", "order": 10, "mode": "views", "label": {"en": "Mailboxes", "de": "Postfächer"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Webmail",
      "de": "Webmail"
    },
    "description": {
      "en": "Mailbox access and controlled mail handoffs.",
      "de": "Postfachzugriff und kontrollierte E-Mail-Übergaben."
    },
    "group": "marketing-communication",
    "licensable": true,
    "entitlementKey": "module:webmail",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_WEBMAIL"
  },
  {
    "id": "support",
    "navigation": {"area": "support-service", "order": 10, "mode": "views", "viewLabels": {"support-stats": {"en": "Statistics", "de": "Statistiken"}, "support-contacts": {"en": "Support contacts", "de": "Supportkontakte"}}},
    "version": "1.0.0",
    "displayName": {
      "en": "Support",
      "de": "Support"
    },
    "description": {
      "en": "Customer tickets and inbox communication.",
      "de": "Kundenanfragen und Postfachkommunikation."
    },
    "group": "service-customers",
    "licensable": true,
    "entitlementKey": "module:support",
    "dependsOn": [],
    "optionalIntegrations": ["crm"],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_SUPPORT"
  },
  {
    "id": "knowledge",
    "navigation": {"area": "knowledge-documents", "order": 10, "mode": "landing", "label": {"en": "Project knowledge", "de": "Projektwissen"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Knowledge",
      "de": "Wissen"
    },
    "description": {
      "en": "Knowledge source management and evidence.",
      "de": "Wissensquellenverwaltung und Belege."
    },
    "group": "knowledge-content",
    "licensable": true,
    "entitlementKey": "module:knowledge",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": undefined
  },
  {
    "id": "cms",
    "navigation": {"area": "marketing", "order": 40, "mode": "landing", "label": {"en": "Website content", "de": "Website-Inhalte"}},
    "version": "1.0.0",
    "displayName": {
      "en": "CMS",
      "de": "CMS"
    },
    "description": {
      "en": "Structured content and publication.",
      "de": "Strukturierte Inhalte und Veröffentlichung."
    },
    "group": "knowledge-content",
    "licensable": true,
    "entitlementKey": "module:cms",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_CMS"
  },
  {
    "id": "seo",
    "navigation": {"area": "marketing", "order": 50, "mode": "landing", "label": {"en": "SEO", "de": "SEO"}},
    "version": "1.0.0",
    "displayName": {
      "en": "SEO",
      "de": "SEO"
    },
    "description": {
      "en": "Search performance, audits and recommendations.",
      "de": "Suchleistung, Prüfungen und Empfehlungen."
    },
    "group": "marketing-communication",
    "licensable": true,
    "entitlementKey": "module:seo",
    "dependsOn": [],
    "optionalIntegrations": [
      "cms",
      "work"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_SEO"
  },
  {
    "id": "issues",
    "navigation": {"area": "project-management", "order": 20, "mode": "landing", "label": {"en": "Issues & releases", "de": "Issues & Releases"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Issues",
      "de": "Meldungen"
    },
    "description": {
      "en": "Issue intake, triage and handoffs.",
      "de": "Meldungseingang, Einordnung und Übergaben."
    },
    "group": "projects-collaboration",
    "licensable": true,
    "entitlementKey": "module:issues",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_ISSUES"
  },
  {
    "id": "service",
    "navigation": {"area": "support-service", "order": 30, "mode": "views"},
    "version": "1.0.0",
    "displayName": {
      "en": "Service",
      "de": "Service"
    },
    "description": {
      "en": "Future repair, warranty and service orders.",
      "de": "Künftige Reparatur-, Garantie- und Serviceaufträge."
    },
    "group": "service-customers",
    "licensable": true,
    "entitlementKey": "module:service",
    "dependsOn": [],
    "optionalIntegrations": [],
    "status": "planned",
    "projectScoped": true
  },
  {
    "id": "representatives",
    "navigation": {"area": "erp-inventory", "order": 50, "mode": "views"},
    "version": "1.0.0",
    "displayName": {
      "en": "Representatives",
      "de": "Vertreter"
    },
    "description": {
      "en": "Effective representative assignments and commercial event receipts.",
      "de": "Wirksame Vertreterzuordnungen und Empfang kaufmännischer Ereignisse."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:representatives",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "sales",
      "finance"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_REPRESENTATIVES"
  },
  {
    "id": "commerce",
    "navigation": {"area": "erp-inventory", "order": 60, "mode": "landing", "label": {"en": "E-commerce", "de": "E-Commerce"}},
    "version": "1.0.0",
    "displayName": {
      "en": "Commerce",
      "de": "E-Commerce"
    },
    "description": {
      "en": "Orbit ERP foundation for external sales channels.",
      "de": "Orbit-ERP-Grundlage für externe Verkaufskanäle."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:commerce",
    "dependsOn": [],
    "optionalIntegrations": [
      "crm",
      "sales",
      "inventory",
      "logistics",
      "finance"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_COMMERCE"
  },
  {
    id: "packtisch",
    version: "1.0.0",
    displayName: { en: "Pack station", de: "Packtisch" },
    description: { en: "Licensed warehouse pack stations.", de: "Lizenzierte Packarbeitsplätze im Lager." },
    group: "sales-commerce",
    licensable: true,
    entitlementKey: "module:packtisch",
    dependsOn: ["sales", "inventory", "logistics"],
    optionalIntegrations: [],
    status: "implemented",
    projectScoped: true,
    installationFlag: "ORBIT_PACKTISCH",
    navigation: { area: "erp-inventory", order: 78, mode: "views" },
  },
];
/** Unknown definitions are never implicitly installed or licensed. */
export function moduleDefinition(id: string): ModuleDefinition | undefined {
  return moduleCatalog.find((module) => module.id === id);
}
export const installedModuleDefinitions = moduleCatalog.filter((module) => module.status === "implemented");

/** Validate catalog edges before any transport registers implementations. */
export function validateModuleCatalog(definitions: readonly ModuleDefinition[]) {
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const definition of definitions) {
    if (!/^[a-z][a-z0-9_-]{1,30}$/.test(definition.id) || ids.has(definition.id)) throw new Error("MODULE_CATALOG_ID_INVALID");
    if (keys.has(definition.entitlementKey)) throw new Error("MODULE_CATALOG_ENTITLEMENT_DUPLICATE");
    if (!definition.navigation || !BUSINESS_AREAS[definition.navigation.area] ||
      !["landing", "views"].includes(definition.navigation.mode) ||
      !Number.isInteger(definition.navigation.order) || definition.navigation.order < 0)
      throw new Error("MODULE_CATALOG_NAVIGATION_INVALID");
    if (!MODULE_GROUPS[definition.group]) throw new Error("MODULE_CATALOG_GROUP_INVALID");
    ids.add(definition.id); keys.add(definition.entitlementKey);
  }
  const pending = new Map(definitions.map(definition => [definition.id, new Set(definition.dependsOn)]));
  for (const definition of definitions) {
    for (const target of [...definition.dependsOn, ...definition.optionalIntegrations])
      if (!ids.has(target) || target === definition.id) throw new Error("MODULE_CATALOG_DEPENDENCY_INVALID");
    if (definition.legacyModule && (!ids.has(definition.legacyModule) || definition.legacyModule === definition.id)) throw new Error("MODULE_CATALOG_LEGACY_INVALID");
  }
  while (pending.size) {
    const ready = [...pending].filter(([, dependencies]) => dependencies.size === 0).map(([id]) => id);
    if (!ready.length) throw new Error("MODULE_CATALOG_DEPENDENCY_CYCLE");
    for (const id of ready) { pending.delete(id); for (const dependencies of pending.values()) dependencies.delete(id); }
  }
}
validateModuleCatalog(moduleCatalog);
