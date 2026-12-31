export const erpAreas = [
  { id: "dashboard", label: { en: "Dashboard", de: "Dashboard" } },
  {
    id: "article-catalog",
    label: { en: "Articles & categories", de: "Artikel & Kategorien" },
  },
  {
    id: "purchasing",
    label: { en: "Procurement & suppliers", de: "Beschaffung & Lieferanten" },
  },
  { id: "inventory", label: { en: "Inventory", de: "Lager" } },
  { id: "customer-directory", label: { en: "Customers", de: "Kunden" } },
  { id: "crm", label: { en: "CRM", de: "CRM" } },
  { id: "sales", label: { en: "Sales", de: "Verkauf" } },
  { id: "payments", label: { en: "Payments", de: "Zahlungen" } },
  { id: "shipping", label: { en: "Shipping", de: "Versand" } },
  { id: "returns", label: { en: "Returns", de: "Retouren" } },
  { id: "commerce", label: { en: "E-commerce", de: "E-Commerce" } },
  { id: "administration", label: { en: "Administration", de: "Verwaltung" } },
] as const;

export const erpDashboard = {
  routeKey: "erp-dashboard",
  path: "erp",
  label: { en: "ERP dashboard", de: "ERP-Dashboard" },
  widgetId: "erp.favorites",
  widgetFeature: "erpFavorites",
} as const;

export type ErpAreaId = (typeof erpAreas)[number]["id"];
type Label = { en: string; de: string };

export const erpGroups = {
  shippingSettings: { en: "Settings", de: "Einstellungen" },
  commerceCatalog: { en: "Articles and listings", de: "Artikel und Listings" },
  commerceStock: { en: "Stock", de: "Bestände" },
  commerceOrders: { en: "Orders", de: "Bestellungen" },
  makers: { en: "Manufacturers & brands", de: "Hersteller & Marken" },
} satisfies Record<string, Label>;

export type ErpTarget = {
  id: string;
  area: Exclude<ErpAreaId, "dashboard">;
  feature?: string;
  label: Label;
  icon:
    | "article"
    | "taxonomy"
    | "maker"
    | "partner"
    | "contact"
    | "cockpit"
    | "offer"
    | "delivery"
    | "invoice"
    | "backlog"
    | "operations"
    | "sales"
    | "purchase"
    | "stock"
    | "shipping"
    | "return"
    | "payment"
    | "settings";
  kind: "overview" | "filter";
  routeKey: string;
  requirements: readonly { moduleId: string; permission: string }[];
  pinnable: boolean;
  query?: Readonly<Record<string, string>>;
  settingsPath?: readonly [area: string, ...segments: string[]];
  parentId?: string;
  group?: keyof typeof erpGroups;
};

export const commerceWorkspaceViews = [
  { id: "commerce-overview", path: "", label: { en: "E-commerce overview", de: "E-Commerce-Übersicht" } },
  { id: "commerce-channels", path: "channels", label: { en: "Sales channels", de: "Verkaufskanäle" } },
  { id: "commerce-accounts", path: "accounts", label: { en: "Platform accounts", de: "Plattformkonten" } },
  { id: "commerce-installations", path: "installations", label: { en: "Connector installations", de: "Connector-Installationen" } },
  { id: "commerce-catalog", path: "catalog", label: { en: "Article assignments", de: "Artikelzuordnungen" }, group: "commerceCatalog" },
  { id: "commerce-listings", path: "listings", label: { en: "Listings", de: "Listings" }, group: "commerceCatalog" },
  { id: "commerce-category-mappings", path: "category-mappings", label: { en: "Category mappings", de: "Kategoriezuordnungen" }, group: "commerceCatalog", feature: "commerceChannelContent" },
  { id: "commerce-attribute-mappings", path: "attribute-mappings", label: { en: "Attribute mappings", de: "Attributzuordnungen" }, group: "commerceCatalog", feature: "commerceChannelContent" },
  { id: "commerce-pricing", path: "pricing", label: { en: "Channel prices", de: "Kanalpreise" }, feature: "commerceChannelPricing" },
  { id: "commerce-stock-rules", path: "stock-rules", label: { en: "Channel rules", de: "Kanalregeln" }, group: "commerceStock", feature: "commerceChannelStock" },
  { id: "commerce-stock-allocations", path: "stock-allocations", label: { en: "Stock allocations", de: "Bestandszuteilungen" }, group: "commerceStock", feature: "commerceChannelStock" },
  { id: "commerce-stock-conflicts", path: "stock-conflicts", label: { en: "Reservations and conflicts", de: "Reservierungen und Konflikte" }, group: "commerceStock", feature: "commerceChannelStock" },
  { id: "commerce-order-imports", path: "order-imports", label: { en: "Order imports", de: "Bestellimporte" }, group: "commerceOrders", feature: "commerceOrderImport" },
  { id: "commerce-clarifications", path: "clarifications", label: { en: "Clarifications", de: "Klärfälle" }, group: "commerceOrders", feature: "commerceOrderImport" },
  { id: "commerce-order-lifecycle", path: "order-lifecycle", label: { en: "Order follow-up", de: "Bestellabwicklung" }, group: "commerceOrders", feature: "commerceOrderLifecycle" },
  { id: "commerce-sync-errors", path: "sync-errors", label: { en: "Synchronization and errors", de: "Synchronisation und Fehler" } },
  { id: "commerce-settings", path: "settings", label: { en: "Settings", de: "Einstellungen" } },
] as const;

const read = (moduleId: string, permission = `${moduleId}.read`) => [
  { moduleId, permission },
];
const orders = read("purchasing", "purchasing.prices.read");

function target(entry: Omit<ErpTarget, "kind" | "pinnable">): ErpTarget {
  return {
    ...entry,
    kind: entry.query ? "filter" : "overview",
    pinnable: !entry.settingsPath,
  };
}

export const stockOperationTargets = {
  movements: { id: "stock-movements", label: { en: "Stock movements", de: "Bestandsbewegungen" } },
  replenishment: { id: "replenishment", label: { en: "Replenishment", de: "Disposition" } },
  transfers: { id: "stock-transfers", label: { en: "Stock transfers", de: "Umlagerungen" } },
  counts: { id: "stock-counts", label: { en: "Stock counts", de: "Inventur" } },
} as const;

export const shippingSettingsTargets = {
  methods: { id: "shipping-methods", label: { en: "Shipping methods", de: "Versandarten" } },
  prices: { id: "shipping-prices", label: { en: "Shipping costs", de: "Versandkosten" } },
  rules: { id: "shipping-rules", label: { en: "Shipping rules and zones", de: "Versandregeln und Zonen" } },
  classes: { id: "shipping-classes", label: { en: "Shipping classes", de: "Versandklassen" } },
  carriers: { id: "shipping-carriers", label: { en: "Carriers", de: "Versanddienstleister" } },
  accounts: { id: "shipping-accounts", label: { en: "Carrier accounts", de: "Versandkonten" } },
  senders: { id: "shipping-senders", label: { en: "Sender profiles", de: "Absenderprofile" } },
  packaging: { id: "shipping-packaging", label: { en: "Packaging", de: "Verpackungen" } },
} as const;

export type StockOperation = keyof typeof stockOperationTargets;
export type ShippingSettingsView = keyof typeof shippingSettingsTargets;

export function isStockOperation(value: string | null): value is StockOperation {
  return value !== null && Object.hasOwn(stockOperationTargets, value);
}

export function isShippingSettingsView(value: string | null): value is ShippingSettingsView {
  return value !== null && Object.hasOwn(shippingSettingsTargets, value);
}

function stockOperation(operation: StockOperation) {
  return target({
    ...stockOperationTargets[operation],
    area: "inventory",
    routeKey: "inventory",
    icon: "stock",
    requirements: read("inventory"),
    query: { view: "stock", stockOperation: operation },
  });
}

export const erpTargets: readonly ErpTarget[] = [
  target({
    id: "articles",
    area: "article-catalog",
    routeKey: "inventory",
    icon: "article",
    label: { en: "Article management", de: "Artikelverwaltung" },
    requirements: read("inventory"),
  }),
  target({
    id: "article-categories",
    area: "article-catalog",
    routeKey: "inventory",
    icon: "taxonomy",
    label: { en: "Categories", de: "Kategorien" },
    requirements: read("inventory"),
    query: { view: "categories" },
  }),
  target({
    id: "manufacturers",
    area: "administration",
    routeKey: "inventory-manufacturers",
    icon: "maker",
    label: { en: "Manufacturers", de: "Hersteller" },
    requirements: read("inventory"),
    group: "makers",
  }),
  target({
    id: "brands",
    area: "administration",
    routeKey: "inventory-brands",
    icon: "maker",
    label: { en: "Brands", de: "Marken" },
    requirements: read("inventory"),
    group: "makers",
  }),
  target({
    id: "article-prices",
    area: "article-catalog",
    routeKey: "sales-pricing",
    icon: "article",
    label: { en: "Article prices", de: "Artikelpreise" },
    requirements: read("sales", "sales.pricing.read"),
    query: { pricingView: "article" },
  }),
  target({
    id: "suppliers",
    area: "purchasing",
    routeKey: "purchasing-suppliers",
    icon: "partner",
    label: { en: "Suppliers", de: "Lieferanten" },
    requirements: read("purchasing"),
  }),
  target({
    id: "purchase-orders",
    area: "purchasing",
    routeKey: "purchasing-orders",
    icon: "purchase",
    label: { en: "Purchase orders", de: "Bestellungen" },
    requirements: orders,
  }),
  ...(
    [
      ["open", "Open", "Offene"],
      ["partial", "Partially received", "Teilweise erhalten"],
      ["completed", "Fully received", "Vollständig erhalten"],
      ["cancelled", "Cancelled", "Stornierte"],
    ] as const
  ).map(([status, en, de]) =>
    target({
      id: `purchase-orders-${status}`,
      area: "purchasing",
      routeKey: "purchasing-orders",
      icon: "purchase",
      label: { en, de },
      requirements: orders,
      query: { status },
      parentId: "purchase-orders",
    }),
  ),
  target({
    id: "purchase-price-lists",
    area: "purchasing",
    routeKey: "purchasing-price-lists",
    icon: "purchase",
    label: { en: "Purchase price lists", de: "Einkaufspreislisten" },
    requirements: [...orders, ...read("inventory")],
  }),
  target({
    id: "dropshipping-orders",
    area: "purchasing",
    routeKey: "purchasing-direct-fulfillment",
    icon: "purchase",
    label: { en: "Dropshipping", de: "Dropshipping" },
    requirements: read("purchasing"),
  }),
  target({
    id: "incoming-invoices",
    area: "purchasing",
    routeKey: "finance.invoices",
    icon: "payment",
    label: { en: "Incoming invoices", de: "Eingangsrechnungen" },
    requirements: read("finance"),
    query: { direction: "payable" },
  }),
  target({
    id: "warehouse-overview",
    area: "inventory",
    routeKey: "inventory-warehouses",
    icon: "stock",
    label: { en: "Warehouse overview", de: "Lagerübersicht" },
    requirements: read("inventory"),
    query: { view: "overview" },
  }),
  target({
    id: "warehouses",
    area: "inventory",
    routeKey: "inventory-warehouses",
    icon: "stock",
    label: { en: "Warehouses and locations", de: "Lager und Lagerplätze" },
    requirements: read("inventory"),
  }),
  target({
    id: "stock-overview",
    area: "inventory",
    routeKey: "inventory",
    icon: "stock",
    label: { en: "Stock overview", de: "Bestandsübersicht" },
    requirements: read("inventory"),
    query: { view: "stock" },
  }),
  stockOperation("movements"),
  stockOperation("replenishment"),
  target({
    id: "goods-receipts",
    area: "inventory",
    routeKey: "purchasing-orders",
    icon: "purchase",
    label: { en: "Goods receipts", de: "Wareneingang" },
    requirements: [
      ...orders,
      ...read("purchasing", "purchasing.orders.receive"),
      ...read("inventory", "inventory.write"),
    ],
    query: { view: "receipts" },
  }),
  target({
    id: "pick-lists",
    area: "inventory",
    routeKey: "sales-orders",
    icon: "delivery",
    label: { en: "Pick lists", de: "Picklisten" },
    requirements: [...read("sales"), ...read("inventory", "inventory.write")],
    query: { view: "pick-lists" },
  }),
  stockOperation("transfers"),
  stockOperation("counts"),
  target({
    id: "customers",
    area: "customer-directory",
    routeKey: "sales-customers",
    icon: "partner",
    label: { en: "Customer management", de: "Kundenverwaltung" },
    requirements: read("sales"),
  }),
  target({
    id: "customer-groups",
    area: "customer-directory",
    routeKey: "sales-customers",
    icon: "partner",
    label: { en: "Customer groups", de: "Kundengruppen" },
    requirements: read("sales"),
    query: { view: "groups" },
  }),
  target({
    id: "customer-conditions",
    area: "customer-directory",
    routeKey: "sales-pricing",
    icon: "payment",
    label: { en: "Customer conditions", de: "Kundenkonditionen" },
    requirements: read("sales", "sales.conditions.read"),
    query: { pricingView: "conditions" },
  }),
  target({
    id: "business-partners",
    area: "crm",
    routeKey: "crm-partners",
    icon: "partner",
    label: { en: "All business partners", de: "Alle Geschäftspartner" },
    requirements: read("crm"),
  }),
  target({
    id: "contacts-documents",
    area: "crm",
    routeKey: "crm",
    icon: "contact",
    label: { en: "Contacts & documents", de: "Kontakte & Dokumente" },
    requirements: read("crm"),
  }),
  target({
    id: "sales-cockpit",
    area: "sales",
    routeKey: "sales",
    icon: "cockpit",
    label: { en: "Sales cockpit", de: "Verkaufscockpit" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-offers",
    area: "sales",
    routeKey: "sales-offers",
    icon: "offer",
    label: { en: "Offers", de: "Angebote" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-orders",
    area: "sales",
    routeKey: "sales-orders",
    icon: "sales",
    label: { en: "Orders", de: "Aufträge" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-deliveries",
    area: "sales",
    routeKey: "sales-deliveries",
    icon: "delivery",
    label: { en: "Delivery notes", de: "Lieferscheine" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-invoices",
    area: "sales",
    routeKey: "sales-invoices",
    icon: "invoice",
    label: { en: "Invoices", de: "Rechnungen" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-backlog",
    area: "sales",
    routeKey: "sales-backlog",
    icon: "backlog",
    label: { en: "Backlog & clarification", de: "Rückstände & Klärung" },
    requirements: read("sales"),
  }),
  target({
    id: "sales-operations",
    area: "sales",
    routeKey: "sales",
    icon: "operations",
    label: { en: "Sales operations", de: "Belegbearbeitung" },
    requirements: read("sales"),
  }),
  target({
    id: "outgoing-invoices",
    area: "sales",
    routeKey: "finance.invoices",
    icon: "payment",
    label: { en: "Outgoing invoices", de: "Ausgangsrechnungen" },
    requirements: read("finance"),
    query: { direction: "receivable" },
  }),
  ...(
    [
      ["overdue", "Overdue", "Überfällige"],
      ["paid", "Paid", "Bezahlte"],
      ["void", "Voided", "Stornierte"],
    ] as const
  ).map(([status, en, de]) =>
    target({
      id: `outgoing-invoices-${status}`,
      area: "sales",
      routeKey: "finance.invoices",
      icon: "payment",
      label: { en, de },
      requirements: read("finance"),
      query: { direction: "receivable", status },
      parentId: "outgoing-invoices",
    }),
  ),
  target({
    id: "invoice-payments",
    area: "payments",
    routeKey: "finance.invoices",
    icon: "payment",
    label: { en: "Invoices & payments", de: "Rechnungen & Zahlungen" },
    requirements: read("finance"),
  }),
  target({
    id: "shipping-dashboard",
    area: "shipping",
    routeKey: "logistics",
    icon: "shipping",
    label: { en: "Dashboard", de: "Dashboard" },
    requirements: read("logistics"),
    query: { view: "dashboard" },
  }),
  target({
    id: "dispatch-workspace",
    area: "shipping",
    routeKey: "logistics",
    icon: "shipping",
    label: { en: "Dispatch workspace", de: "Versandabwicklung" },
    requirements: [...read("logistics"), ...read("sales")],
    feature: "dispatchWorkspace",
    query: { view: "dispatch" },
  }),
  target({
    id: "shipments",
    area: "shipping",
    routeKey: "logistics",
    icon: "shipping",
    label: { en: "Shipments", de: "Sendungen" },
    requirements: read("logistics"),
    query: { view: "shipments" },
  }),
  target({
    id: "supplier-dispatch",
    area: "shipping",
    routeKey: "logistics-direct-fulfillment",
    icon: "shipping",
    label: { en: "Supplier dispatch", de: "Lieferantenversand" },
    requirements: read("logistics"),
  }),
  ...Object.entries(shippingSettingsTargets).map(([view, destination]) =>
    target({
      ...destination,
      area: "shipping",
      group: "shippingSettings",
      routeKey: "logistics",
      icon: "shipping",
      requirements: read("logistics", view === "rules" || view === "prices" ? "logistics.settings" : "logistics.read"),
      query: { view },
    }),
  ),
  target({
    id: "customer-returns",
    area: "returns",
    routeKey: "logistics",
    icon: "return",
    label: { en: "Customer returns", de: "Kundenretouren" },
    requirements: read("logistics"),
    query: { view: "returns" },
  }),
  ...commerceWorkspaceViews.map((view) => target({
    id: view.id, area: "commerce", routeKey: view.id, icon: "sales", label: view.label,
    requirements: [
      ...read("commerce"),
      ...(view.id === "commerce-pricing" ? read("sales", "sales.pricing.read") : []),
      ...(("group" in view && (view.group === "commerceStock" || view.group === "commerceCatalog")) ||
        view.id === "commerce-pricing" ? read("inventory") : []),
      ...(view.id === "commerce-order-imports" ? read("sales") : []),
    ],
    group: "group" in view ? view.group : undefined,
    feature: "feature" in view ? view.feature : undefined,
  })),
  target({
    id: "packtisch-settings",
    area: "administration",
    routeKey: "settings",
    icon: "settings",
    label: { en: "Pack stations", de: "Packtische" },
    requirements: read("packtisch", "platform.project.own"),
    settingsPath: ["modules", "packtisch", "settings"],
  }),
  target({
    id: "general-settings",
    area: "administration",
    routeKey: "settings",
    icon: "settings",
    label: { en: "General settings", de: "Allgemeine Einstellungen" },
    requirements: [],
    settingsPath: ["profile", "profile"],
  }),
  target({
    id: "currencies",
    area: "administration",
    routeKey: "settings",
    icon: "settings",
    label: { en: "Currencies", de: "Währungen" },
    requirements: read("finance"),
    settingsPath: ["modules", "finance", "currencies"],
  }),
  target({
    id: "tax-rates",
    area: "administration",
    routeKey: "inventory-tax-rates",
    icon: "settings",
    label: { en: "Tax rates", de: "Steuersätze" },
    requirements: read("inventory"),
  }),
  target({
    id: "units",
    area: "administration",
    routeKey: "inventory-units",
    icon: "settings",
    label: { en: "Units of measure", de: "Mengeneinheiten" },
    requirements: read("inventory", "inventory.write"),
  }),

  ...(
    [
      ["item-groups", "Item groups", "Warengruppen"],
      ["article-tags", "Tags", "Tags"],
      ["attributes", "Attributes", "Merkmale"],
      ["variant-groups", "Variant groups", "Variantengruppen"],
    ] as const
  ).map(([id, en, de]) =>
    target({
      id,
      area: "administration",
      routeKey: `inventory-${id}`,
      icon: "taxonomy",
      label: { en, de },
      requirements: read("inventory"),
    }),
  ),
  target({
    id: "discount-groups",
    area: "administration",
    routeKey: "sales-pricing",
    icon: "taxonomy",
    label: { en: "Discount groups", de: "Rabattgruppen" },
    requirements: read("sales", "sales.pricing.read"),
    query: { pricingView: "drafts" },
  }),
  target({
    id: "erp-workflows",
    area: "administration",
    routeKey: "sales-erp-workflows",
    icon: "settings",
    feature: "erpWorkflows",
    label: { en: "Workflows", de: "Workflows" },
    requirements: read("sales"),
  }),
  target({
    id: "order-review-rules",
    area: "administration",
    routeKey: "sales-order-review-rules",
    icon: "settings",
    feature: "salesOrderReview",
    label: { en: "Order review rules", de: "Auftragsprüfung" },
    requirements: read("sales", "sales.settings"),
  }),
  target({
    id: "orders-needing-review",
    area: "sales",
    routeKey: "sales-orders",
    icon: "sales",
    feature: "salesOrderReview",
    label: { en: "Needs review", de: "Zur Prüfung" },
    requirements: read("sales"),
    query: { view: "review" },
  }),
  target({
    id: "payment-terms",
    area: "administration",
    routeKey: "settings",
    icon: "settings",
    label: { en: "Payment terms", de: "Zahlungsbedingungen" },
    requirements: read("finance"),
    settingsPath: ["modules", "finance", "payment-conditions"],
  }),
];
