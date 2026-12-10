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
import {
  studioProfileDocumentSchema,
  type StudioProfileDocument,
  type StudioProfileView,
} from "./profile.ts";
import { articleListTable, partnerListTable } from "./table-references.ts";
import type { StudioTableDefinition } from "./table.ts";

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

export type StudioReferenceProfile = keyof typeof references;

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
  label: string,
) {
  const ranks = new Map(priority.map((id, index) => [id, index]));
  const protectedIds = new Set(
    definition.columns.filter((column) => column.protected).map(({ id }) => id),
  );
  const columns = definition.standardLayout.columns
    .map((column) => ({
      ...column,
      visible: ranks.has(column.id) || protectedIds.has(column.id),
      ...(column.id === "name" ? { label } : {}),
    }))
    .sort(
      (left, right) =>
        (ranks.get(left.id) ?? priority.length) -
        (ranks.get(right.id) ?? priority.length),
    );
  return { ...definition.standardLayout, columns };
}

/** Presentation-only starting points. Installation creates no assignments. */
export function studioReferenceProfile(
  key: StudioReferenceProfile,
  locale: "de" | "en",
  availableViewKeys?: ReadonlySet<string>,
): StudioProfileDocument {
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

  const views: StudioProfileView[] = [
    table(articleListTable, reference.columns, caption("Artikel", "Article")),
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

  return studioProfileDocumentSchema.parse({
    schemaVersion: 1,
    name,
    views: availableViewKeys
      ? views.filter(({ viewKey }) => availableViewKeys.has(viewKey))
      : views,
  });
}
