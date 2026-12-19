import {
  walkStudioNodes,
  type StudioContainerNode,
  type StudioLayout,
  type StudioLayoutType,
  type StudioNode,
  type StudioView,
} from "./layout.ts";

function allocate(used: Set<string>, prefix: string) {
  let index = 1;
  while (used.has(prefix + "-" + index)) index++;
  const id = prefix + "-" + index;
  used.add(id);
  return id;
}

function structuralNode(
  nodes: readonly StudioNode[],
  kind: StudioContainerNode["kind"],
) {
  const item = nodes[0];
  return nodes.length === 1 && item && "children" in item && item.kind === kind
    ? item
    : undefined;
}

function containsMenu(children: readonly StudioNode[]) {
  return children.some(
    ({ kind }) =>
      kind === "navItem" ||
      kind === "navGroup" ||
      kind === "navHeading" ||
      kind === "navDivider" ||
      kind === "tabs",
  );
}

/** Create compatible structure around the existing content. Return null if a
 * conversion would silently discard navigation behavior or omit content. */
export function changeStudioLayoutType(
  layout: StudioLayout,
  layoutType: StudioLayoutType,
  locale: "de" | "en" = "en",
): StudioLayout | null {
  const originalType = layout.layoutType ?? "form";
  const detailsTitle = "Details";
  const tabTitle = locale === "de" ? "Übersicht" : "Overview";
  if (layout.schemaVersion === 2 && originalType === layoutType) return layout;

  const found = [...walkStudioNodes(layout.nodes)];
  const used = new Set(found.map(({ node }) => node.id));
  const wrap = (
    kind: StudioContainerNode["kind"],
    children: StudioNode[],
    title?: string,
  ): StudioContainerNode => ({
    id: allocate(used, kind),
    kind,
    span: 12,
    children,
    ...(title ? { title } : {}),
  });
  const result = (nodes: StudioNode[]): StudioLayout => ({
    schemaVersion: 2,
    layoutType,
    nodes,
  });

  if (originalType === "form") {
    if (layoutType === "form") return result(layout.nodes);
    const tabs = () =>
      wrap("tabs", [wrap("tab", [wrap("tabContent", layout.nodes)], tabTitle)]);
    if (layoutType === "tabs") return result([tabs()]);
    const items = layoutType === "hybrid" ? [tabs()] : layout.nodes;
    return result([wrap("navigation", [wrap("navItem", items, detailsTitle)])]);
  }

  const navigation = structuralNode(layout.nodes, "navigation");
  const tabs = structuralNode(layout.nodes, "tabs");
  if (tabs && layoutType === "hybrid")
    return result([
      wrap("navigation", [wrap("navItem", [tabs], detailsTitle)]),
    ]);

  if (tabs && layoutType === "tree") {
    const children: StudioContainerNode[] = [];
    for (const tab of tabs.children) {
      if (!("children" in tab) || tab.kind !== "tab") return null;
      const panel = structuralNode(tab.children, "tabContent");
      if (!panel) return null;
      children.push({
        ...tab,
        kind: "navItem",
        children: [{ ...panel, kind: "section" }],
      });
    }
    return result([{ ...tabs, kind: "navigation", children }]);
  }

  if (navigation && layoutType === "tabs" && originalType === "tree") {
    const children: StudioContainerNode[] = [];
    for (const entry of navigation.children) {
      if (
        !("children" in entry) ||
        entry.kind !== "navItem" ||
        containsMenu(entry.children)
      )
        return null;
      children.push({
        ...entry,
        kind: "tab",
        children: [wrap("tabContent", entry.children)],
      });
    }
    return result([{ ...navigation, kind: "tabs", children }]);
  }

  if (navigation && (layoutType === "hybrid" || layoutType === "tree")) {
    const tabContainers = found.filter(({ node }) => node.kind === "tabs");
    if (layoutType === "tree" && tabContainers.length === 0)
      return result(layout.nodes);
    if (layoutType === "hybrid") {
      if (tabContainers.length) return result(layout.nodes);
      const entry = found.find(({ node }) => node.kind === "navItem")?.node;
      if (!entry || !("children" in entry)) {
        const tab = wrap("tab", [wrap("tabContent", [])], tabTitle);
        return result([
          {
            ...navigation,
            children: [
              ...navigation.children,
              wrap("navItem", [wrap("tabs", [tab])], detailsTitle),
            ],
          },
        ]);
      }
      const ordinary = entry.children.filter(
        ({ kind }) =>
          kind !== "navItem" &&
          kind !== "navGroup" &&
          kind !== "navHeading" &&
          kind !== "navDivider",
      );
      const menu = entry.children.filter((node) => !ordinary.includes(node));
      const replacement: StudioContainerNode = {
        ...entry,
        children: [
          wrap("tabs", [wrap("tab", [wrap("tabContent", ordinary)], tabTitle)]),
          ...menu,
        ],
      };
      function replace(nodes: StudioNode[]): StudioNode[] {
        return nodes.map((node) => {
          if (node.id === entry!.id) return replacement;
          return "children" in node
            ? { ...node, children: replace(node.children) }
            : node;
        });
      }
      return result(replace(layout.nodes));
    }
  }

  // An unadorned one-entry wrapper can be removed without dropping properties.
  // Leave everything else in place until the editor explicitly simplifies it.
  function unadorned(node: StudioContainerNode) {
    return (
      node.titleSource !== "custom" &&
      !node.rule &&
      !node.icon &&
      !node.appearance &&
      !node.description &&
      (!node.title ||
        node.title === "Details" ||
        node.title === "Overview" ||
        node.title === "Übersicht")
    );
  }
  const nav =
    navigation && unadorned(navigation)
      ? structuralNode(navigation.children, "navItem")
      : undefined;
  const tabList =
    tabs ??
    (nav && unadorned(nav) ? structuralNode(nav.children, "tabs") : undefined);
  const tab =
    tabList && unadorned(tabList)
      ? structuralNode(tabList.children, "tab")
      : undefined;
  const pane =
    tab && unadorned(tab)
      ? structuralNode(tab.children, "tabContent")
      : undefined;
  const plainNav =
    nav && unadorned(nav) && !containsMenu(nav.children)
      ? nav.children
      : undefined;
  const content = pane && unadorned(pane) ? pane.children : plainNav;

  if (layoutType === "tabs" && tabList) return result([tabList]);
  if (!content) return null;
  return changeStudioLayoutType(
    { schemaVersion: 2, layoutType: "form", nodes: content },
    layoutType,
    locale,
  );
}

/** Clone presentation nodes with new IDs. Single-use references belong to their
 * original region, so the duplicate remains an editable layout structure. */
export function cloneStudioBranch(
  node: StudioNode,
  occupiedNodes: readonly StudioNode[],
  view: Pick<StudioView, "complexComponents">,
  createId: (node: StudioNode) => string,
): StudioNode | null {
  const present = [...walkStudioNodes(occupiedNodes)].map(({ node }) => node);
  const ids = new Set(present.map(({ id }) => id));
  const fields = new Set(
    present
      .filter((node) => node.kind === "field")
      .map(({ fieldId }) => fieldId),
  );
  const components = new Set(
    present
      .filter((node) => node.kind === "registered")
      .map(({ componentId }) => componentId),
  );
  const repeatable = new Set(
    view.complexComponents
      ?.filter((item) => item.repeatable)
      .map(({ id }) => id),
  );
  function clone(item: StudioNode): StudioNode | null {
    if (item.kind === "field") {
      if (fields.has(item.fieldId)) return null;
      fields.add(item.fieldId);
    } else if (item.kind === "registered") {
      if (components.has(item.componentId) && !repeatable.has(item.componentId))
        return null;
      components.add(item.componentId);
    }
    const candidate = createId(item);
    const id =
      !ids.has(candidate) && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(candidate)
        ? candidate
        : allocate(ids, "copy");
    ids.add(id);
    const copied = structuredClone(item);
    if (!("children" in copied)) return { ...copied, id };
    delete copied.isDefault;
    return {
      ...copied,
      id,
      children: copied.children.flatMap((child) => {
        const result = clone(child);
        return result ? [result] : [];
      }),
    };
  }
  return clone(node);
}
