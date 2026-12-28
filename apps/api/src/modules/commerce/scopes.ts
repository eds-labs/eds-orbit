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
} as const;

export const commerceApiScopes: ApiScopeDef[] = [
  { key: commerceScopes.installationRead, access: "read", description: { en: "Read this connector installation", de: "Diese Connector-Installation lesen" } },
  { key: commerceScopes.installationReport, access: "write", description: { en: "Report capabilities and discovered channels", de: "Fähigkeiten und erkannte Kanäle melden" } },
  { key: commerceScopes.channelRead, access: "read", description: { en: "Read authorized channel profiles", de: "Freigegebene Kanalprofile lesen" } },
  { key: commerceScopes.syncRead, access: "read", description: { en: "Read snapshots and changes", de: "Vollabzüge und Änderungen lesen" } },
  { key: commerceScopes.syncReport, access: "write", description: { en: "Request snapshots or report synchronization", de: "Vollabzüge anfordern oder Abgleich melden" } },
  { key: commerceScopes.catalogRead, access: "read", description: { en: "Read assigned articles and variants", de: "Zugeordnete Artikel und Varianten lesen" } },
  { key: commerceScopes.listingRead, access: "read", description: { en: "Read listings and external references", de: "Listings und externe Referenzen lesen" } },
  { key: commerceScopes.listingReport, access: "write", description: { en: "Report observed publication state", de: "Beobachteten Veröffentlichungsstatus melden" } },
];
