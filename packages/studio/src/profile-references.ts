import {
  fullArticleStandardLayout,
  fullArticleStudioViewKey,
} from "./inventory-full.ts";
import {
  quickArticleStandardLayout,
  quickArticleStudioViewKey,
} from "./inventory-quick.ts";
import {
  partnerDetailStandardLayout,
  partnerDetailViewKey,
  partnerQuickEditStandardLayout,
  partnerQuickEditViewKey,
} from "./crm-partner.ts";
import {
  customerDetailStandardLayout,
  customerDetailStudioViewKey,
  customerListTable,
  customerQuickStandardLayout,
  customerQuickStudioViewKey,
} from "./sales-customer.ts";
import {
  supplierDetailStudioViewKey,
  supplierListTable,
  supplierQuickStudioViewKey,
  supplierStandardLayout,
} from "./purchasing-supplier.ts";
import type { StudioLayout, StudioNode } from "./layout.ts";
import { salesBacklogTable } from "./sales-backlog.ts";
import { salesCockpitTable } from "./sales-cockpit.ts";
import { salesDeliveryListTable } from "./sales-deliveries.ts";
import { salesInvoiceListTable } from "./sales-invoices.ts";
import { salesOfferListTable } from "./sales-offer-list.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioViewKey,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioViewKey,
} from "./sales-order-record.ts";
import {
  studioProfileDocumentSchema,
  type StudioProfileDocument,
  type StudioProfileView,
} from "./profile.ts";
import { articleListTable, partnerListTable } from "./table-references.ts";
import { projectStudioTableDefinition, type StudioTableDefinition } from "./table.ts";

const references = {
  sales: {
    names: { de: "Vertrieb", en: "Sales" },
    columns: ["sku", "name", "available", "salesEnabled", "ean"],
    quickTab: "master",
    fullEntry: "master",
    fullTab: "commercial",
  },
  purchasing: {
    names: { de: "Einkauf", en: "Purchasing" },
    columns: [
      "sku",
      "name",
      "manufacturer",
      "manufacturerPartNumber",
      "brand",
      "purchasingEnabled",
      "onHand",
    ],
    quickTab: "commerce",
    fullEntry: "sources",
    fullTab: "maker",
  },
  warehouse: {
    names: { de: "Lager", en: "Warehouse" },
    columns: ["sku", "name", "ean", "onHand", "reserved", "available", "unit"],
    quickTab: "stock",
    fullEntry: "positions",
    fullTab: "identity",
  },
} as const;

export const salesOrderReferenceKeys = [
  "sales",
  "warehouse",
  "accounting",
] as const;
export type SalesOrderReferenceProfile =
  (typeof salesOrderReferenceKeys)[number];
export type StudioReferenceProfile = keyof typeof references | "accounting";

export const salesOrderReferenceFormKeys: ReadonlySet<string> = new Set([
  salesOrderQuickStudioViewKey,
  salesOrderDetailStudioViewKey,
]);

const orders = {
  sales: {
    label: { de: "Aufträge · Vertrieb", en: "Orders · Sales" },
    columns: [
      "orderNumber",
      "customerName",
      "releaseStatus",
      "deliveryDate",
      "orderValue",
      "clarification",
      "availability",
      "fulfillment",
      "source",
      "orderStatus",
      "createdAt",
    ],
    section: "overview",
    dateDirection: "desc",
  },
  warehouse: {
    label: {
      de: "Aufträge · Lager und Versand",
      en: "Orders · Warehouse and shipping",
    },
    columns: [
      "orderNumber",
      "deliveryStatus",
      "deliveryDate",
      "availability",
      "fulfillment",
      "clarification",
      "shippingStatus",
      "orderStatus",
      "customerName",
      "createdAt",
    ],
    section: "positions",
    dateDirection: "asc",
  },
  accounting: {
    label: { de: "Aufträge · Buchhaltung", en: "Orders · Accounting" },
    columns: [
      "orderNumber",
      "invoiceStatus",
      "paymentStatus",
      "orderValue",
      "customerName",
      "createdAt",
    ],
    section: "documents",
    dateDirection: "desc",
  },
} as const;

const deliveryReference = {
  definition: salesDeliveryListTable,
  columns: ["reference", "orderReference", "deliveredOn", "kind"],
};

type RelatedReferenceTable = {
  definition: StudioTableDefinition;
  columns: readonly string[];
  source?: { module: string; permission: string };
};

const relatedReferenceTables = {
  sales: [
    {
      definition: salesOfferListTable,
      columns: [
        "reference",
        "customerName",
        "status",
        "validThrough",
        "revision",
        "updatedAt",
      ],
    },
    {
      definition: salesCockpitTable,
      columns: ["priority", "reference", "cause", "due", "owner", "action"],
    },
  ],
  warehouse: [
    {
      definition: salesBacklogTable,
      columns: [
        "order",
        "article",
        "need",
        "available",
        "promisedOn",
        "cause",
        "action",
      ],
      source: { module: "inventory", permission: "inventory.read" },
    },
    deliveryReference,
  ],
  accounting: [
    {
      definition: salesInvoiceListTable,
      columns: [
        "reference",
        "customerName",
        "documentStatus",
        "issuedOn",
        "total",
        "sourceStatus",
      ],
      source: { module: "finance", permission: "finance.read" },
    },
    deliveryReference,
  ],
} satisfies Record<
  SalesOrderReferenceProfile,
  readonly RelatedReferenceTable[]
>;

export function salesOrderRelatedReferenceTables(
  key: SalesOrderReferenceProfile,
): readonly RelatedReferenceTable[] {
  return relatedReferenceTables[key];
}

export const salesOrderReferenceOptions = salesOrderReferenceKeys.map(
  (key) => ({
    key,
    label: orders[key].label,
  }),
);

function arrangeNodes(
  layout: StudioLayout,
  navigationEntry: string | null,
  tabContainer: string,
  firstTab: string,
): StudioLayout {
  function arrange(nodes: readonly StudioNode[]): StudioNode[] {
    return nodes.map((node) => {
      if (!("children" in node)) return node;
      let children = arrange(node.children);
      if (node.id === tabContainer) {
        children = children.map((child) =>
          child.kind === "tab"
            ? { ...child, isDefault: child.id === firstTab }
            : child,
        );
      }
      return {
        ...node,
        children,
        ...(node.kind === "navItem" && navigationEntry
          ? { isDefault: node.id === navigationEntry }
          : {}),
      };
    });
  }
  return { ...layout, nodes: arrange(layout.nodes) };
}

function arrangeColumns(
  definition: StudioTableDefinition,
  priority: readonly string[],
  label?: string,
) {
  const ranks = new Map(priority.map((id, index) => [id, index]));
  const protectedIds = new Set(
    definition.columns.filter((column) => column.protected).map(({ id }) => id),
  );
  const columns = definition.standardLayout.columns
    .map((column) => ({
      ...column,
      visible: ranks.has(column.id) || protectedIds.has(column.id),
      ...(column.id === "name" && label ? { label } : {}),
    }))
    .sort(
      (left, right) =>
        (ranks.get(left.id) ?? priority.length) -
        (ranks.get(right.id) ?? priority.length),
    );
  return { ...definition.standardLayout, columns };
}

function salesOrderReferenceViews(
  key: SalesOrderReferenceProfile,
  locale: "de" | "en",
  definition: StudioTableDefinition,
): StudioProfileView[] {
  const { columns, section, dateDirection } = orders[key];
  const includePayments =
    key === "accounting" &&
    definition.columns.some(({ id }) => id === "paymentStatus");
  function recordLayout(layout: StudioLayout): StudioLayout {
    return {
      ...layout,
      nodes: layout.nodes.map((node) => {
        if (node.kind !== "tabs" && node.kind !== "navigation") return node;
        return {
          ...node,
          children: node.children
            .filter(({ id }) => id !== "payments" || includePayments)
            .map((child) =>
              child.kind === "tab" || child.kind === "navItem"
                ? { ...child, isDefault: child.id === section }
                : child,
            ),
        };
      }),
    };
  }
  return [
    {
      viewKey: salesOrderListTable.viewKey,
      kind: "table",
      source: "configuration",
      configuration: {
        ...arrangeColumns(definition, columns),
        sorting: [{ id: "createdAt", direction: dateDirection }],
      },
    },
    {
      viewKey: salesOrderQuickStudioViewKey,
      kind: "form",
      source: "configuration",
      configuration: recordLayout(salesOrderQuickStandardLayout(locale)),
    },
    {
      viewKey: salesOrderDetailStudioViewKey,
      kind: "form",
      source: "configuration",
      configuration: recordLayout(salesOrderDetailStandardLayout(locale)),
    },
  ];
}

function salesRelatedReferenceViews(
  key: SalesOrderReferenceProfile,
  authorizedTables: readonly StudioTableDefinition[],
): StudioProfileView[] {
  const available = new Map(
    authorizedTables.map((table) => [table.viewKey, table]),
  );
  return salesOrderRelatedReferenceTables(key).flatMap(
    ({ definition, columns }) => {
      const table = available.get(definition.viewKey);
      return table
        ? [
            {
              viewKey: table.viewKey,
              kind: "table" as const,
              source: "configuration" as const,
              configuration: arrangeColumns(table, columns),
            },
          ]
        : [];
    },
  );
}

/** The admin entry uses the current project/actor's projected Sales tables. */
export function salesOrderReferenceProfile(
  key: SalesOrderReferenceProfile,
  locale: "de" | "en",
  authorizedTable: StudioTableDefinition,
  name: string = orders[key].label[locale],
  relatedTables: readonly StudioTableDefinition[] = [],
): StudioProfileDocument {
  return studioProfileDocumentSchema.parse({
    schemaVersion: 1,
    name,
    views: [
      ...salesOrderReferenceViews(key, locale, authorizedTable),
      ...salesRelatedReferenceViews(key, relatedTables),
    ],
  });
}

/** Presentation-only starting points. Installation creates no assignments. */
export function studioReferenceProfile(
  key: StudioReferenceProfile,
  locale: "de" | "en",
  availableViewKeys?: ReadonlySet<string>,
): StudioProfileDocument {
  if (key === "accounting") {
    const document = salesOrderReferenceProfile(
      key,
      locale,
      salesOrderListTable,
    );
    return availableViewKeys
      ? {
          ...document,
          views: document.views.filter(({ viewKey }) =>
            availableViewKeys.has(viewKey),
          ),
        }
      : document;
  }
  const reference = references[key];
  const name = reference.names[locale];
  const caption = (de: string, en: string) =>
    `${locale === "de" ? de : en} · ${name}`;
  function table(
    definition: StudioTableDefinition,
    columns: readonly string[],
    label: string,
  ): StudioProfileView {
    return {
      viewKey: definition.viewKey,
      kind: "table",
      source: "configuration",
      configuration: arrangeColumns(definition, columns, label),
    };
  }
  function form(
    viewKey: string,
    configuration: StudioLayout,
  ): StudioProfileView {
    return { viewKey, kind: "form", source: "configuration", configuration };
  }

  const articleReferenceTable = projectStudioTableDefinition(
    articleListTable,
    ({ permission, requiresPermissions }) =>
      (!permission || permission.startsWith("inventory.")) &&
      (requiresPermissions ?? []).every((key) => key.startsWith("inventory.")),
  );
  if (!articleReferenceTable)
    throw new Error("The Inventory reference layout must retain every protected column");

  const views: StudioProfileView[] = [
    table(articleReferenceTable, reference.columns, caption("Artikel", "Article")),
    form(
      quickArticleStudioViewKey,
      arrangeNodes(
        quickArticleStandardLayout(locale),
        null,
        "quick-article-tabs",
        reference.quickTab,
      ),
    ),
    form(
      fullArticleStudioViewKey,
      arrangeNodes(
        fullArticleStandardLayout(locale),
        reference.fullEntry,
        "master-tabs",
        reference.fullTab,
      ),
    ),
  ];

  if (key === "sales" || key === "purchasing") {
    const initial = key === "sales" ? "identity" : "profiles";
    views.push(
      table(
        partnerListTable,
        ["name", "roles", "kind", "blockedAt", "updatedAt"],
        caption("Geschäftspartner", "Business partner"),
      ),
      form(
        partnerDetailViewKey,
        arrangeNodes(partnerDetailStandardLayout(locale), initial, "", ""),
      ),
      form(
        partnerQuickEditViewKey,
        arrangeNodes(
          partnerQuickEditStandardLayout(locale),
          null,
          "partner-quick-tabs",
          initial,
        ),
      ),
    );
  }
  if (key === "sales") {
    views.push(
      table(
        customerListTable,
        ["name", "number", "territoryName", "groupName", "active"],
        caption("Kunden", "Customers"),
      ),
      form(
        customerQuickStudioViewKey,
        arrangeNodes(
          customerQuickStandardLayout(locale),
          null,
          "quick-customer-tabs",
          "master",
        ),
      ),
      form(customerDetailStudioViewKey, customerDetailStandardLayout(locale)),
    );
  }
  if (key === "purchasing") {
    views.push(
      table(
        supplierListTable,
        ["name", "number", "groupName", "active"],
        caption("Lieferanten", "Suppliers"),
      ),
      form(
        supplierQuickStudioViewKey,
        arrangeNodes(
          supplierStandardLayout(locale, "quick"),
          null,
          "supplier-quick-tabs",
          "master",
        ),
      ),
      form(
        supplierDetailStudioViewKey,
        arrangeNodes(
          supplierStandardLayout(locale, "detail"),
          "general",
          "",
          "",
        ),
      ),
    );
  }
  if (key === "warehouse") {
    const lookup = ["number", "name", "active"];
    views.push(
      table(customerListTable, lookup, caption("Kunden", "Customers")),
      table(supplierListTable, lookup, caption("Lieferanten", "Suppliers")),
    );
  }

  // The legacy, unscoped references only include their original views.
  if (availableViewKeys && (key === "sales" || key === "warehouse")) {
    views.push(...salesOrderReferenceViews(key, locale, salesOrderListTable));
  }

  return studioProfileDocumentSchema.parse({
    schemaVersion: 1,
    name,
    views: availableViewKeys
      ? views.filter(({ viewKey }) => availableViewKeys.has(viewKey))
      : views,
  });
}
