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
export type ModuleDefinition = {
  id: string; version: string; displayName: {en: string; de: string};
  description: {en: string; de: string}; group: ModuleGroup; licensable: boolean;
  entitlementKey: string; dependsOn: readonly string[]; optionalIntegrations: readonly string[];
  status: "implemented" | "planned"; projectScoped: boolean;
  legacyModule?: string; installationFlag?: string;
};
export const moduleCatalog: readonly ModuleDefinition[] = [
  {
    "id": "crm",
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
      "finance"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "finance",
    "installationFlag": "ORBIT_SALES"
  },
  {
    "id": "finance",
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
    "id": "logistics",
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
      "hr"
    ],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_WORK"
  },
  {
    "id": "collaboration",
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
      "work"
    ],
    "status": "implemented",
    "projectScoped": true,
    "legacyModule": "work",
    "installationFlag": "ORBIT_COLLABORATION"
  },
  {
    "id": "customer-portal",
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
    "optionalIntegrations": [],
    "status": "implemented",
    "projectScoped": true,
    "installationFlag": "ORBIT_SUPPORT"
  },
  {
    "id": "knowledge",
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
    "version": "1.0.0",
    "displayName": {
      "en": "Representatives",
      "de": "Vertreter"
    },
    "description": {
      "en": "Future independent representative and commission administration.",
      "de": "Künftige unabhängige Vertreter- und Provisionsverwaltung."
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
    "status": "planned",
    "projectScoped": true
  },
  {
    "id": "commerce",
    "version": "1.0.0",
    "displayName": {
      "en": "Commerce",
      "de": "Commerce"
    },
    "description": {
      "en": "Future native Orbit interface for the independent Commerce Hub.",
      "de": "Künftige native Orbit-Schnittstelle für den eigenständigen Commerce Hub."
    },
    "group": "sales-commerce",
    "licensable": true,
    "entitlementKey": "module:commerce",
    "dependsOn": [],
    "optionalIntegrations": [
      "sales",
      "inventory",
      "logistics"
    ],
    "status": "planned",
    "projectScoped": true
  }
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
