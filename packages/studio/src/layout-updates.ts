import {
  articlePricingGroup,
  fullArticleStudioView,
  insertArticlePricingGroup,
} from "./inventory-full.ts";
import {
  migrateStudioLayout,
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
  type StudioNode,
  type StudioView,
} from "./layout.ts";

type Locale = "de" | "en";

type LayoutUpdate = {
  id: string;
  apply(layout: StudioLayout, locale: Locale): StudioLayout;
};

function addArticlePricing(layout: StudioLayout, locale: Locale): StudioLayout {
  const pricing = articlePricingGroup(locale);
  const placed = new Set<string>();
  const ids = new Set<string>();
  for (const { node } of walkStudioNodes(layout.nodes)) {
    ids.add(node.id);
    if (node.kind === "registered") placed.add(node.componentId);
  }
  const missing = pricing.children.flatMap((entry) => {
    const panel = entry.kind === "navItem" ? entry.children[0] : undefined;
    return entry.kind === "navItem" &&
      panel?.kind === "registered" &&
      !placed.has(panel.componentId)
      ? [{ entry, panel }]
      : [];
  });
  if (!missing.length) return layout;

  function availableId(id: string) {
    let candidate = id;
    for (let suffix = 1; ids.has(candidate); suffix++)
      candidate = `${id}-${suffix}`;
    ids.add(candidate);
    return candidate;
  }

  const root = layout.nodes[0];
  if (root?.kind === "navigation") {
    const additions: StudioNode[] = missing.map(({ entry, panel }) => ({
      ...entry,
      id: availableId(entry.id),
      children: [{ ...panel, id: availableId(panel.id) }],
    }));
    const group = root.children.find(
      (node) =>
        node.kind === "navGroup" && node.id === pricing.id && !node.rule,
    );
    const children =
      group?.kind === "navGroup"
        ? root.children.map((node) =>
            node === group
              ? { ...group, children: [...group.children, ...additions] }
              : node,
          )
        : insertArticlePricingGroup(root.children, {
            ...pricing,
            id: availableId(pricing.id),
            children: additions,
          });
    return { ...layout, nodes: [{ ...root, children }] };
  }
  if (root?.kind === "tabs") {
    const additions: StudioNode[] = missing.map(({ entry, panel }) => ({
      kind: "tab",
      id: availableId(entry.id),
      span: 12,
      title: entry.title,
      children: [
        {
          kind: "tabContent",
          id: availableId(`${entry.id}-content`),
          span: 12,
          children: [{ ...panel, id: availableId(panel.id) }],
        },
      ],
    }));
    return {
      ...layout,
      nodes: [{ ...root, children: [...root.children, ...additions] }],
    };
  }

  // Keep the original form order and put each new function in its own disclosure.
  const sections: StudioNode[] = missing.map(({ entry, panel }) => ({
    kind: "collapse",
    id: availableId(entry.id),
    span: 12,
    title: entry.title,
    children: [{ ...panel, id: availableId(panel.id) }],
  }));
  return {
    ...layout,
    nodes: [
      ...layout.nodes,
      {
        kind: "section",
        id: availableId(pricing.id),
        title: pricing.title,
        span: 12,
        children: sections,
      },
    ],
  };
}

/** Ordered recipe IDs identify the feature update, independently of saved revision and schema versions. */
const layoutUpdates: readonly {
  view: StudioView;
  updates: readonly LayoutUpdate[];
}[] = [
  {
    view: fullArticleStudioView,
    updates: [
      { id: "inventory.article.detail.pricing.v1", apply: addArticlePricing },
    ],
  },
];

export function planStudioLayoutUpdate(
  viewKey: string,
  layout: StudioLayout,
  locale: Locale,
) {
  const release = layoutUpdates.find(({ view }) => view.key === viewKey);
  if (!release) return { status: "current" as const };
  const migrated = migrateStudioLayout(release.view, layout);
  if (!migrated.ok) return { status: "blocked" as const };
  let next = migrated.layout;
  const applied: string[] = [];
  for (const recipe of release.updates) {
    const updated = recipe.apply(next, locale);
    if (updated === next) continue;
    applied.push(recipe.id);
    next = updated;
  }
  if (!applied.length) return { status: "current" as const };
  const validated = validateStudioLayout(release.view, next, "publish");
  return validated.ok
    ? {
        status: "available" as const,
        layout: validated.layout,
        updates: applied,
      }
    : { status: "blocked" as const };
}
