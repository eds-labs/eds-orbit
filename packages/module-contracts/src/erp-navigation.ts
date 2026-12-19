export const erpAreas = [
  { id: "dashboard", label: { en: "Dashboard", de: "Dashboard" } },
  { id: "sales", label: { en: "Sales", de: "Verkauf" } },
  { id: "purchasing", label: { en: "Purchasing", de: "Einkauf" } },
  { id: "inventory", label: { en: "Inventory", de: "Lager" } },
  { id: "shipping", label: { en: "Shipping", de: "Versand" } },
  { id: "returns", label: { en: "Returns", de: "Retouren" } },
  { id: "payments", label: { en: "Payments", de: "Zahlungen" } },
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
  makers: { en: "Manufacturers & brands", de: "Hersteller & Marken" },
  partners: { en: "Business partners", de: "Geschäftspartner" },
  taxonomy: { en: "Article classification", de: "Artikelklassifikation" },
} satisfies Record<string, Label>;

export type ErpTarget = {
  id: string;
  area: Exclude<ErpAreaId, "dashboard">;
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
    | "payment";
  kind: "overview" | "filter";
  routeKey: string;
  requirements: readonly { moduleId: string; permission: string }[];
  pinnable: boolean;
  query?: Readonly<Record<string, string>>;
  parentId?: string;
  group?: keyof typeof erpGroups;
};

const read = (moduleId: string, permission = `${moduleId}.read`) => [
  { moduleId, permission },
];
const orders = read("purchasing", "purchasing.prices.read");

function target(entry: Omit<ErpTarget, "kind" | "pinnable">): ErpTarget {
  return {
    ...entry,
    kind: entry.query ? "filter" : "overview",
    pinnable: true,
  };
}

export const erpTargets: readonly ErpTarget[] = [
  target({
    id: "sales-cockpit",
    area: "sales",
    routeKey: "sales",
    icon: "cockpit",
    label: { en: "Cockpit", de: "Cockpit" },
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
    label: { en: "Price lists", de: "Preislisten" },
    requirements: [...orders, ...read("inventory")],
  }),
  target({
    id: "dropshipping-orders",
    area: "purchasing",
    routeKey: "purchasing-direct-fulfillment",
    icon: "purchase",
    label: { en: "Dropshipping orders", de: "Dropshipping-Bestellungen" },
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
    id: "stock-overview",
    area: "inventory",
    routeKey: "inventory",
    icon: "stock",
    label: { en: "Stock overview", de: "Bestandsübersicht" },
    requirements: read("inventory"),
    query: { view: "stock" },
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
  target({
    id: "customer-returns",
    area: "returns",
    routeKey: "logistics",
    icon: "return",
    label: { en: "Customer returns", de: "Kundenretouren" },
    requirements: read("logistics"),
    query: { view: "returns" },
  }),
  target({
    id: "invoice-payments",
    area: "payments",
    routeKey: "finance.invoices",
    icon: "payment",
    label: { en: "Invoices & payments", de: "Rechnungen & Zahlungen" },
    requirements: read("finance"),
  }),
  target({
    id: "articles",
    area: "administration",
    routeKey: "inventory",
    icon: "article",
    label: { en: "Articles", de: "Artikel" },
    requirements: read("inventory"),
  }),
  target({
    id: "article-categories",
    area: "administration",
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
    id: "customers",
    area: "administration",
    routeKey: "sales-customers",
    icon: "partner",
    label: { en: "Customers", de: "Kunden" },
    requirements: read("sales"),
    group: "partners",
  }),
  target({
    id: "suppliers",
    area: "administration",
    routeKey: "purchasing-suppliers",
    icon: "partner",
    label: { en: "Suppliers", de: "Lieferanten" },
    requirements: read("purchasing"),
    group: "partners",
  }),
  target({
    id: "business-partners",
    area: "administration",
    routeKey: "crm-partners",
    icon: "partner",
    label: { en: "All business partners", de: "Alle Geschäftspartner" },
    requirements: read("crm"),
    group: "partners",
  }),
  target({
    id: "contacts-documents",
    area: "administration",
    routeKey: "crm",
    icon: "contact",
    label: { en: "Contacts & documents", de: "Kontakte & Dokumente" },
    requirements: read("crm"),
  }),
  ...(
    [
      ["item-groups", "Item groups", "Warengruppen"],
      ["article-tags", "Article tags", "Artikel-Tags"],
      ["attributes", "Article attributes", "Artikelmerkmale"],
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
      group: "taxonomy",
    }),
  ),
];
