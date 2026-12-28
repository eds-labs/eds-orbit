import type { ApiScopeDef } from "../../platform/modules/contributions.ts";

export const commerceScopes = {
  installationRead: "commerce:installation.read",
  installationReport: "commerce:installation.report",
  channelRead: "commerce:channel.read",
  syncRead: "commerce:sync.read",
  syncReport: "commerce:sync.report",
  catalogRead: "commerce:catalog.read",
  listingRead: "commerce:listing.read",
  listingReport: "commerce:listing.report",
  stockRead: "commerce:stock.read",
  stockConsume: "commerce:stock.consume",
  stockPublication: "commerce:stock.publication.report",
  stockReconcile: "commerce:stock.reconcile",
  pricingReport: "commerce:pricing.report",
  taxonomyRead: "commerce:taxonomy.read",
  taxonomyReport: "commerce:taxonomy.report",
} as const;

export const commerceApiScopes: ApiScopeDef[] = [
  { key: commerceScopes.stockRead, access: "read", description: { en: "Read backed channel stock", de: "Gedeckten Kanalbestand lesen" } },
  { key: commerceScopes.stockConsume, access: "write", description: { en: "Report channel stock consumption", de: "Verbrauch von Kanalbestand melden" } },
  { key: commerceScopes.stockPublication, access: "write", description: { en: "Report applied channel stock", de: "Angewandten Kanalbestand melden" } },
  { key: commerceScopes.stockReconcile, access: "write", description: { en: "Reconcile channel stock evidence", de: "Kanalbestandsnachweise abgleichen" } },
  { key: commerceScopes.pricingReport, access: "write", description: { en: "Report observed channel prices", de: "Beobachtete Kanalpreise melden" } },
  { key: commerceScopes.taxonomyRead, access: "read", description: { en: "Read approved channel taxonomy and mappings", de: "Bestätigte Kanaltaxonomie und Mappings lesen" } },
  { key: commerceScopes.taxonomyReport, access: "write", description: { en: "Propose channel taxonomy changes", de: "Änderungen an der Kanaltaxonomie vorschlagen" } },
  { key: commerceScopes.installationRead, access: "read", description: { en: "Read this connector installation", de: "Diese Connector-Installation lesen" } },
  { key: commerceScopes.installationReport, access: "write", description: { en: "Report capabilities and discovered channels", de: "Fähigkeiten und erkannte Kanäle melden" } },
  { key: commerceScopes.channelRead, access: "read", description: { en: "Read authorized channel profiles", de: "Freigegebene Kanalprofile lesen" } },
  { key: commerceScopes.syncRead, access: "read", description: { en: "Read snapshots and changes", de: "Vollabzüge und Änderungen lesen" } },
  { key: commerceScopes.syncReport, access: "write", description: { en: "Request snapshots or report synchronization", de: "Vollabzüge anfordern oder Abgleich melden" } },
  { key: commerceScopes.catalogRead, access: "read", description: { en: "Read assigned articles and variants", de: "Zugeordnete Artikel und Varianten lesen" } },
  { key: commerceScopes.listingRead, access: "read", description: { en: "Read listings and external references", de: "Listings und externe Referenzen lesen" } },
  { key: commerceScopes.listingReport, access: "write", description: { en: "Report observed publication state", de: "Beobachteten Veröffentlichungsstatus melden" } },
];
