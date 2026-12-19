import type { ComponentData, Data } from "@puckeditor/core";
import {
  studioChildAllowed,
  studioLayoutBounds,
  type StudioCondition,
  type StudioLayout,
  type StudioLayoutType,
  type StudioNode,
  type StudioNodeKind,
  type StudioSpan,
  type StudioVisibility,
  type StudioTitleSource,
  type StudioView,
} from "../../../../../packages/studio/src/layout";
import { studioPlacementTitle } from "../../../../../packages/studio/src/layout-titles.ts";
import type { Locale } from "@/lib/i18n";
import type { StudioDetail } from "./api";

export const puckRootZone = "root:default-zone";
export const puckChildrenSlot = "items";

export function puckType(kind: StudioNodeKind, id?: string): string {
  if (kind === "field") return `field-${id}`;
  if (kind === "registered") return `registered-${id}`;
  return `layout-${kind}`;
}

export function puckKind(type: string): StudioNodeKind {
  if (type.startsWith("field-")) return "field";
  if (type.startsWith("registered-")) return "registered";
  return type.slice("layout-".length) as StudioNodeKind;
}

type StudioPuckRoot = {
  title?: string;
  studioSchemaVersion?: 2;
  layoutType?: StudioLayoutType;
};

export function puckLayoutType(data: Data): StudioLayoutType | null {
  const root = data.root.props as StudioPuckRoot | undefined;
  return root?.studioSchemaVersion === 2 ? (root.layoutType ?? "form") : null;
}

export function studioViewForDesigner(detail: StudioDetail): StudioView {
  return {
    ...detail.view,
    fields: detail.fields,
    standardLayout: detail.standardLayout,
    ...detail.definition,
  };
}

export function puckChildAllowed(
  parentType: string | null,
  childType: string,
  layoutType: StudioLayoutType | null,
): boolean {
  const child = puckKind(childType);
  if (layoutType === null) return !advancedKind(child);
  if (parentType === null) {
    if (layoutType === "tabs") return child === "tabs";
    if (layoutType === "tree" || layoutType === "hybrid")
      return child === "navigation";
    return (
      studioChildAllowed("root", child) &&
      child !== "tabs" &&
      child !== "navigation"
    );
  }
  if (child === "tabs" && layoutType !== "hybrid") return false;
  return studioChildAllowed(puckKind(parentType), child);
}

export function advancedKind(kind: StudioNodeKind): boolean {
  return [
    "navigation",
    "navGroup",
    "navItem",
    "navDivider",
    "navHeading",
    "tabs",
    "tab",
    "tabContent",
    "space",
    "collapse",
    "registered",
  ].includes(kind);
}

export type PuckTitle = { text: string; source?: StudioTitleSource };

export function puckDisplayTitle(
  viewKey: string | undefined,
  kind: StudioNodeKind,
  id: string,
  value: PuckTitle | undefined,
  locale: Locale,
) {
  return studioPlacementTitle(
    viewKey,
    { id, kind, title: value?.text, titleSource: value?.source },
    locale,
  );
}

type PuckProps = {
  id: string;
  span: StudioSpan;
  title?: PuckTitle;
  description?: string;
  label?: string;
  helpText?: string;
  visibility?: StudioVisibility;
  items?: ComponentData[];
  rule?: StudioCondition;
  icon?: string;
  isDefault?: boolean;
  appearance?: Record<string, unknown>;
  size?: string;
  componentProps?: Record<string, unknown>;
};

export function encodePlacement(node: StudioNode): ComponentData {
  const placement: PuckProps = {
    id: node.id,
    span: node.span,
    ...("rule" in node && node.rule ? { rule: node.rule } : {}),
  };
  if (node.kind === "field") {
    return {
      type: puckType(node.kind, node.fieldId),
      props: {
        ...placement,
        label: node.label ?? "",
        helpText: node.helpText ?? "",
        visibility: node.visibility ?? "always",
      },
    };
  }
  if (node.kind === "registered") {
    return {
      type: puckType(node.kind, node.componentId),
      props: { ...placement, componentProps: node.props ?? {} },
    };
  }
  return {
    type: puckType(node.kind),
    props: {
      ...placement,
      ...("title" in node
        ? { title: { text: node.title ?? "", source: node.titleSource } }
        : {}),
      ...("description" in node && node.description
        ? { description: node.description }
        : {}),
      ...("icon" in node && node.icon ? { icon: node.icon } : {}),
      ...("isDefault" in node && node.isDefault ? { isDefault: true } : {}),
      ...("appearance" in node && node.appearance
        ? { appearance: node.appearance }
        : {}),
      ...("size" in node && node.size ? { size: node.size } : {}),
      ...("children" in node
        ? { [puckChildrenSlot]: node.children.map(encodePlacement) }
        : {}),
    },
  };
}

/** The Puck document stays in the editor. Only allowlisted Orbit placements reach the API. */
export function toPuckData(layout: StudioLayout): Data {
  const props: StudioPuckRoot =
    layout.schemaVersion === 2
      ? { studioSchemaVersion: 2, layoutType: layout.layoutType ?? "form" }
      : {};
  return {
    root: { props },
    content: layout.nodes.map(encodePlacement),
  };
}

export function fromPuckData(
  data: Data,
  detail: Pick<StudioDetail, "fields" | "components" | "definition">,
): StudioLayout {
  const structure = puckLayoutType(data);
  const fields = new Map(
    detail.fields.map((field) => [puckType("field", field.id), field]),
  );
  const components = new Map(
    detail.components
      .filter((component) => component.kind !== "field")
      .map((component) => [puckType(component.kind), component]),
  );
  const registered = new Map(
    detail.definition?.complexComponents?.map((component) => [
      puckType("registered", component.id),
      component,
    ]),
  );

  function decode(item: ComponentData): StudioNode {
    const {
      id,
      span,
      title,
      description,
      label,
      helpText,
      visibility,
      items,
      rule,
      icon,
      isDefault,
      appearance,
      size,
      componentProps,
    } = item.props as PuckProps;
    const placement = { id, span, ...(structure && rule ? { rule } : {}) };
    const field = fields.get(item.type);
    if (field)
      return {
        ...placement,
        kind: "field",
        fieldId: field.id,
        ...(label?.trim() ? { label: label.trim() } : {}),
        ...(helpText?.trim() ? { helpText: helpText.trim() } : {}),
        ...(visibility && visibility !== "always" ? { visibility } : {}),
      };

    const complex = registered.get(item.type);
    if (complex && structure) {
      const props = Object.fromEntries(
        Object.entries(componentProps ?? {}).filter(
          ([key, value]) =>
            Object.hasOwn(complex.properties, key) &&
            (typeof value === "boolean" ||
              typeof value === "number" ||
              (typeof value === "string" && value.trim().length > 0)),
        ),
      );
      return {
        ...placement,
        kind: "registered",
        componentId: complex.id,
        props,
      } as StudioNode;
    }

    const component = components.get(item.type);
    if (!component || (!structure && advancedKind(component.kind)))
      throw new Error("Unregistered Studio placement");
    const visual =
      appearance &&
      Object.fromEntries(
        Object.entries(appearance).filter(
          ([, value]) => value !== "" && value !== undefined,
        ),
      );
    return {
      ...placement,
      kind: component.kind,
      ...(title?.text.trim()
        ? { title: title.text.trim(), ...(title.source ? { titleSource: title.source } : {}) }
        : {}),
      ...(structure && description?.trim()
        ? { description: description.trim() }
        : {}),
      ...((component.kind === "heading" || component.kind === "navHeading") &&
      !title?.text.trim()
        ? { title: "" }
        : {}),
      ...(component.container ? { children: (items ?? []).map(decode) } : {}),
      ...(structure && icon ? { icon } : {}),
      ...(structure && isDefault ? { isDefault: true } : {}),
      ...(structure && visual && Object.keys(visual).length
        ? { appearance: visual }
        : {}),
      ...(structure && size ? { size } : {}),
    } as StudioNode;
  }

  return structure
    ? {
        schemaVersion: 2,
        layoutType: structure,
        nodes: data.content.map(decode),
      }
    : { schemaVersion: 1, nodes: data.content.map(decode) };
}

/** Cardinality and drop hierarchy apply while editing, even before a draft can publish. */
export function puckHierarchyValid(
  data: Data,
  detail: Pick<StudioDetail, "definition">,
): boolean {
  const structure = puckLayoutType(data);
  if (!structure) return true;
  let count = 0;
  const { depth: depthLimit, nodes: nodeLimit } = studioLayoutBounds(
    detail.definition ?? {},
    2,
  );
  function branch(
    content: Data["content"],
    parentType: string | null,
    depth: number,
  ): boolean {
    const kinds = content.map((item) => puckKind(item.type));
    if (
      (parentType === null && structure !== "form" && content.length > 1) ||
      (parentType !== null &&
        puckKind(parentType) === "navItem" &&
        kinds.filter((kind) => kind === "tabs").length > 1) ||
      (parentType !== null &&
        puckKind(parentType) === "tab" &&
        kinds.filter((kind) => kind === "tabContent").length > 1)
    )
      return false;
    return content.every(
      ({ type, props }) =>
        ++count <= nodeLimit &&
        depth <= depthLimit &&
        puckChildAllowed(parentType, type, structure) &&
        (!Array.isArray(props[puckChildrenSlot]) ||
          branch(props[puckChildrenSlot], type, depth + 1)),
    );
  }
  return branch(data.content, null, 1);
}
