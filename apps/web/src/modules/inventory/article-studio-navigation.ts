import type { Locale } from "@/lib/i18n";
import {
  articlePricingGroup,
  insertArticlePricingGroup,
} from "../../../../../packages/studio/src/inventory-full.ts";
import {
  fullArticleStudioComponentIds as componentIds,
  fullArticleStudioComponents,
} from "../../../../../packages/studio/src/inventory-full-components.ts";
import {
  walkStudioNodes,
  type StudioLayout,
  type StudioNode,
} from "../../../../../packages/studio/src/layout.ts";
import type { PricingSection } from "./article-pricing";

export const articlePricingComponentIds = {
  "pricing-overview": componentIds.pricingOverview,
  "pricing-sales": componentIds.pricingSales,
  "pricing-purchase": componentIds.pricingPurchase,
  "pricing-conditions": componentIds.pricingConditions,
  "pricing-calculation": componentIds.pricingCalculation,
  "pricing-history": componentIds.pricingHistory,
} satisfies Record<PricingSection, string>;

/** Complete the business navigation at runtime without changing a published or personal layout. */
export function withArticleStudioNavigation(
  layout: StudioLayout,
  locale: Locale,
): StudioLayout {
  const placed = new Set<string>();
  const ids = new Set<string>();
  for (const { node } of walkStudioNodes(layout.nodes)) {
    ids.add(node.id);
    if (node.kind === "registered") placed.add(node.componentId);
  }
  function freeId(id: string) {
    let candidate = id;
    for (let suffix = 1; ids.has(candidate); suffix++)
      candidate = `${id}-${suffix}`;
    ids.add(candidate);
    return candidate;
  }

  const pricing = articlePricingGroup(locale);
  const missing = pricing.children.flatMap((entry): StudioNode[] => {
    if (entry.kind !== "navItem") return [];
    const panel = entry.children[0];
    if (panel?.kind !== "registered" || placed.has(panel.componentId))
      return [];
    return [
      {
        ...entry,
        id: freeId(entry.id),
        children: [{ ...panel, id: freeId(panel.id) }],
      },
    ];
  });
  const pricingIds = new Set<string>(Object.values(articlePricingComponentIds));
  const otherSections: StudioNode[] = fullArticleStudioComponents
    .filter(({ id }) => !placed.has(id) && !pricingIds.has(id))
    .map((component) => ({
      id: freeId(`section-${component.id}`),
      kind: "navItem",
      title: component.label[locale],
      span: 12,
      children: [
        {
          id: freeId(`panel-${component.id}`),
          kind: "registered",
          componentId: component.id,
          span: component.defaultSpan,
        },
      ],
    }));
  const additional: StudioNode[] = otherSections.length
    ? [
        {
          id: freeId("article-additional-sections"),
          kind: "navGroup",
          span: 12,
          title:
            locale === "de"
              ? "Weitere Artikelbereiche"
              : "More article sections",
          children: otherSections,
        },
      ]
    : [];

  const root = layout.nodes[0];
  if (root?.kind === "navigation") {
    if (!missing.length && !additional.length) return layout;
    const existing = root.children.find(
      (node) =>
        node.kind === "navGroup" && node.id === pricing.id && !node.rule,
    );
    const children =
      missing.length && existing?.kind === "navGroup"
        ? root.children.map((node) =>
            node === existing
              ? { ...existing, children: [...existing.children, ...missing] }
              : node,
          )
        : root.children;
    const withPricing =
      missing.length && !existing
        ? insertArticlePricingGroup(children, {
            ...pricing,
            id: freeId(pricing.id),
            children: missing,
          })
        : children;
    return {
      ...layout,
      nodes: [{ ...root, children: [...withPricing, ...additional] }],
    };
  }

  // Older form and tabs layouts become the default destination, with their original controls and tabs.
  const title = locale === "de" ? "Artikeldetails" : "Article details";
  return {
    ...layout,
    schemaVersion: 2,
    layoutType: "hybrid",
    nodes: [
      {
        id: freeId("article-navigation"),
        kind: "navigation",
        span: 12,
        children: [
          {
            id: freeId("article-layout"),
            kind: "navItem",
            title,
            span: 12,
            isDefault: true,
            children: layout.nodes,
          },
          ...(missing.length
            ? [{ ...pricing, id: freeId(pricing.id), children: missing }]
            : []),
          ...additional,
        ],
      },
    ],
  };
}
