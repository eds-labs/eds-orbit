export const commerceDashboardId = "erp.commerce";

export const commerceDashboardWidgets = {
  channels: { title: { de: "Aktive Verkaufskanäle", en: "Active sales channels" }, target: "commerce-channels", query: "status=active" },
  connections: { title: { de: "Connector-Verbindungsstatus", en: "Connector connection status" }, target: "commerce-installations" },
  synchronization: { title: { de: "Letzte erfolgreiche Synchronisation", en: "Last successful synchronization" }, target: "commerce-sync-errors" },
  listings: { title: { de: "Veröffentlichte und fehlerhafte Listings", en: "Published and failed listings" }, target: "commerce-listings" },
  content: { title: { de: "Fehlende Artikeldaten und Zuordnungen", en: "Missing article data and mappings" }, target: "commerce-listings", feature: "ORBIT_COMMERCE_CHANNEL_CONTENT", query: "readiness=blocked" },
  prices: { title: { de: "Fehlende oder ungültige Kanalpreise", en: "Missing or invalid channel prices" }, target: "commerce-pricing", feature: "ORBIT_COMMERCE_CHANNEL_PRICING", query: "status=attention" },
  conflicts: { title: { de: "Bestandskonflikte", en: "Stock conflicts" }, target: "commerce-stock-conflicts", feature: "ORBIT_COMMERCE_CHANNEL_STOCK" },
  imports: { title: { de: "Neue Bestellimporte", en: "New order imports" }, target: "commerce-order-imports", feature: "ORBIT_COMMERCE_ORDER_IMPORT", query: "status=accepted" },
  clarifications: { title: { de: "Offene Klärfälle", en: "Open clarifications" }, target: "commerce-clarifications", feature: "ORBIT_COMMERCE_ORDER_IMPORT" },
  followUp: { title: { de: "Offene Bestellabwicklung", en: "Open order follow-up" }, target: "commerce-order-lifecycle", feature: "ORBIT_COMMERCE_ORDER_LIFECYCLE", query: "queue=open" },
} as const;

export type CommerceDashboardMetric = keyof typeof commerceDashboardWidgets;
export type CommerceMetricValue = {
  label: { de: string; en: string };
  value: number | string | null;
  query?: string;
};
