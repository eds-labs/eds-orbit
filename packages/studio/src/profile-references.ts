import {
  fullArticleStandardLayout,
  fullArticleStudioViewKey,
} from "./inventory-full.ts";
import {
  quickArticleStandardLayout,
  quickArticleStudioViewKey,
} from "./inventory-quick.ts";
import type { StudioLayout, StudioNode } from "./layout.ts";
import {
  studioProfileDocumentSchema,
  type StudioProfileDocument,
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
): StudioProfileDocument {
  const reference = references[key];
  const name = reference.names[locale];
  const views = [
    {
      viewKey: articleListTable.viewKey,
      kind: "table",
      source: "configuration",
      configuration: arrangeColumns(
        articleListTable,
        reference.columns,
        locale === "de" ? "Artikel · " + name : "Article · " + name,
      ),
    },
    {
      viewKey: quickArticleStudioViewKey,
      kind: "form",
      source: "configuration",
      configuration: arrangeNodes(
        quickArticleStandardLayout(locale),
        null,
        "quick-article-tabs",
        reference.quickTab,
      ),
    },
    {
      viewKey: fullArticleStudioViewKey,
      kind: "form",
      source: "configuration",
      configuration: arrangeNodes(
        fullArticleStandardLayout(locale),
        reference.fullEntry,
        "master-tabs",
        reference.fullTab,
      ),
    },
    ...(key === "sales"
      ? [
          {
            viewKey: partnerListTable.viewKey,
            kind: "table",
            source: "configuration",
            configuration: arrangeColumns(
              partnerListTable,
              ["name", "roles", "kind", "status", "updatedAt"],
              locale === "de"
                ? "Geschäftspartner · Vertrieb"
                : "Business partner · Sales",
            ),
          },
        ]
      : []),
  ];
  return studioProfileDocumentSchema.parse({ schemaVersion: 1, name, views });
}
