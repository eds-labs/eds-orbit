import { z } from "zod";
import {
  parseStudioCondition,
  type StudioCondition,
  type StudioConditionSource,
  type StudioConditionValue,
} from "./conditions.ts";

export {
  conditionOperatorsForSource,
  evaluateStudioCondition,
  studioConditionOperators,
  type StudioCondition,
  type StudioConditionOperator,
  type StudioConditionSource,
  type StudioConditionValue,
} from "./conditions.ts";

export const studioSpans = [3, 4, 6, 8, 9, 12] as const;
export type StudioSpan = (typeof studioSpans)[number];
export type StudioMode = "view" | "edit" | "create";
export type StudioVisibility = "always" | StudioMode;
export type StudioText = Readonly<{ de: string; en: string }>;
export const studioLayoutTypes = ["form", "tabs", "tree", "hybrid"] as const;
export type StudioLayoutType = (typeof studioLayoutTypes)[number];
export const studioIcons = [
  "overview",
  "details",
  "contact",
  "address",
  "communication",
  "stock",
  "sales",
  "documents",
  "media",
  "settings",
] as const;
export type StudioIcon = (typeof studioIcons)[number];

export type StudioField = Readonly<{
  id: string;
  module: string;
  entity: string;
  label: StudioText;
  description?: StudioText;
  helpText?: StudioText;
  dataType: "string" | "reference" | "enum" | "number" | "boolean";
  control: "text" | "reference" | "select" | "number" | "checkbox";
  binding: string;
  defaultSpan: StudioSpan;
  allowedSpans: readonly StudioSpan[];
  requiredIn: readonly StudioMode[];
  readOnlyIn: readonly StudioMode[];
  modes: readonly StudioMode[];
  readPermission: string;
  writePermission: string | null;
  introducedIn: number;
  status: "active" | "deprecated";
  category: StudioText;
  sample: string;
}>;

export type StudioPropertyValue = string | number | boolean;
export type StudioComponentProperty = Readonly<{
  type: "boolean" | "string" | "number" | "enum";
  label: StudioText;
  values?: readonly string[];
  required?: boolean;
}>;
export type StudioComplexComponent = Readonly<{
  id: string;
  label: StudioText;
  description?: StudioText;
  category?: "information" | "status" | "table" | "action" | "media" | "module";
  entities: readonly string[];
  views: readonly string[];
  modes: readonly StudioMode[];
  permission: string;
  license?: string;
  minSpan: StudioSpan;
  defaultSpan: StudioSpan;
  properties: Readonly<Record<string, StudioComponentProperty>>;
  repeatable: boolean;
  dataNeeds: readonly string[];
  state: "own" | "shared" | "none";
  preview: StudioText | "synthetic";
  version: number;
  status?: "active" | "deprecated";
}>;
export type StudioPreviewContext = Readonly<{
  id: string;
  label: StudioText;
  values: Readonly<Record<string, StudioConditionValue>>;
  mode?: StudioMode;
}>;

export const studioContainerKinds = [
  "group",
  "section",
  "row",
  "column",
  "collapse",
  "navigation",
  "navGroup",
  "navItem",
  "tabs",
  "tab",
  "tabContent",
] as const;
export type StudioContainerKind = (typeof studioContainerKinds)[number];
const legacyContainerKinds = ["group", "section", "row", "column"] as const;
const sizes = ["small", "medium", "large"] as const;

export type StudioAppearance = {
  gap?: (typeof sizes)[number];
  align?: "start" | "center" | "end" | "stretch";
  border?: boolean;
  tabletSpan?: StudioSpan;
  mobileSpan?: StudioSpan;
  initiallyCollapsed?: boolean;
};
type Placement = { id: string; span: StudioSpan; rule?: StudioCondition };
export type StudioFieldNode = Placement & {
  kind: "field";
  fieldId: string;
  label?: string;
  helpText?: string;
  visibility?: StudioVisibility;
};
export type StudioRegisteredNode = Placement & {
  kind: "registered";
  componentId: string;
  props?: Record<string, StudioPropertyValue>;
};
export type StudioTitleSource = "custom" | "component";

export type StudioContainerNode = Placement & {
  kind: StudioContainerKind;
  title?: string;
  titleSource?: StudioTitleSource;
  description?: string;
  icon?: StudioIcon;
  isDefault?: boolean;
  appearance?: StudioAppearance;
  children: StudioNode[];
};
export type StudioNode =
  | StudioFieldNode
  | StudioRegisteredNode
  | StudioContainerNode
  | (Placement & { kind: "heading" | "navHeading"; title: string; titleSource?: StudioTitleSource })
  | (Placement & { kind: "divider" | "navDivider" })
  | (Placement & { kind: "space"; size?: (typeof sizes)[number] });
export type StudioNodeKind = StudioNode["kind"];

export type StudioLayout = {
  schemaVersion: 1 | 2;
  layoutType?: StudioLayoutType;
  nodes: StudioNode[];
};
export type StudioView = Readonly<{
  key: string;
  module: string;
  entity: string;
  label: StudioText;
  fields: readonly StudioField[];
  standardLayout: StudioLayout;
  /** Union of fields the owning domain could require in each supported mode. */
  conditionallyRequiredFields?: Partial<Record<StudioMode, readonly string[]>>;
  /** Missing layout types means this view deliberately only accepts v1. */
  layoutTypes?: readonly StudioLayoutType[];
  modes?: readonly StudioMode[];
  conditionSources?: readonly StudioConditionSource[];
  complexComponents?: readonly StudioComplexComponent[];
  previewContexts?: readonly StudioPreviewContext[];
  limits?: Readonly<{ nodes?: number; depth?: number }>;
}>;

export type StudioComponentDefinition = Readonly<{
  kind: StudioNodeKind;
  label: StudioText;
  container: boolean;
  defaultSpan: StudioSpan;
  group?: "layout" | "navigation" | "tabs" | "module";
  introducedIn?: 2;
}>;
export const studioComponents = [
  {
    kind: "field",
    label: { de: "Feld", en: "Field" },
    container: false,
    defaultSpan: 6,
  },
  {
    kind: "group",
    label: { de: "Gruppe", en: "Group" },
    container: true,
    defaultSpan: 12,
  },
  {
    kind: "section",
    label: { de: "Abschnitt", en: "Section" },
    container: true,
    defaultSpan: 12,
  },
  {
    kind: "row",
    label: { de: "Zeile", en: "Row" },
    container: true,
    defaultSpan: 12,
  },
  {
    kind: "column",
    label: { de: "Spalte", en: "Column" },
    container: true,
    defaultSpan: 6,
  },
  {
    kind: "heading",
    label: { de: "Überschrift", en: "Heading" },
    container: false,
    defaultSpan: 12,
  },
  {
    kind: "divider",
    label: { de: "Trennlinie", en: "Divider" },
    container: false,
    defaultSpan: 12,
  },
  {
    kind: "collapse",
    label: { de: "Klappbereich", en: "Collapsible section" },
    container: true,
    defaultSpan: 12,
    group: "layout",
    introducedIn: 2,
  },
  {
    kind: "space",
    label: { de: "Abstand", en: "Space" },
    container: false,
    defaultSpan: 12,
    group: "layout",
    introducedIn: 2,
  },
  {
    kind: "navigation",
    label: { de: "Detailnavigation", en: "Detail navigation" },
    container: true,
    defaultSpan: 12,
    group: "navigation",
    introducedIn: 2,
  },
  {
    kind: "navGroup",
    label: { de: "Navigationsgruppe", en: "Navigation group" },
    container: true,
    defaultSpan: 12,
    group: "navigation",
    introducedIn: 2,
  },
  {
    kind: "navItem",
    label: { de: "Navigationseintrag", en: "Navigation item" },
    container: true,
    defaultSpan: 12,
    group: "navigation",
    introducedIn: 2,
  },
  {
    kind: "navHeading",
    label: { de: "Navigationsüberschrift", en: "Navigation heading" },
    container: false,
    defaultSpan: 12,
    group: "navigation",
    introducedIn: 2,
  },
  {
    kind: "navDivider",
    label: { de: "Navigationstrennlinie", en: "Navigation divider" },
    container: false,
    defaultSpan: 12,
    group: "navigation",
    introducedIn: 2,
  },
  {
    kind: "tabs",
    label: { de: "Tab-Bereich", en: "Tab container" },
    container: true,
    defaultSpan: 12,
    group: "tabs",
    introducedIn: 2,
  },
  {
    kind: "tab",
    label: { de: "Tab", en: "Tab" },
    container: true,
    defaultSpan: 12,
    group: "tabs",
    introducedIn: 2,
  },
  {
    kind: "tabContent",
    label: { de: "Tab-Inhalt", en: "Tab content" },
    container: true,
    defaultSpan: 12,
    group: "tabs",
    introducedIn: 2,
  },
  {
    kind: "registered",
    label: { de: "Fachkomponente", en: "Registered component" },
    container: false,
    defaultSpan: 12,
    group: "module",
    introducedIn: 2,
  },
] as const satisfies readonly StudioComponentDefinition[];

export const studioLayoutLimits = {
  bytes: 48 * 1024,
  nodes: 100,
  depth: 6,
  label: 160,
  helpText: 500,
} as const;
const studioV2Limits = { nodes: 150, depth: 9 } as const;
const maximumLimits = { nodes: 200, depth: 12 } as const;

const placement = {
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/),
  span: z.union(studioSpans.map((span) => z.literal(span))),
};
const title = z.string().trim().min(1).max(studioLayoutLimits.label);
const titleSource = z.enum(["custom", "component"]).optional();
const help = z.string().trim().max(studioLayoutLimits.helpText);
const nodeList = z.array(z.unknown()).max(maximumLimits.nodes);
const fields = {
  fieldId: z.string().min(1).max(128),
  label: title.optional(),
  helpText: help.optional(),
};
const versionOne = z.strictObject({
  schemaVersion: z.literal(1),
  nodes: nodeList,
});
const versionTwo = z.strictObject({
  schemaVersion: z.literal(2),
  layoutType: z.enum(studioLayoutTypes),
  nodes: nodeList,
});
const legacyNode = z.discriminatedUnion("kind", [
  z.strictObject({
    ...placement,
    ...fields,
    kind: z.literal("field"),
    visibility: z.enum(["always", "view", "edit"]).optional(),
  }),
  z.strictObject({
    ...placement,
    kind: z.enum(legacyContainerKinds),
    title: title.optional(),
    titleSource,
    children: nodeList,
  }),
  z.strictObject({ ...placement, kind: z.literal("heading"), title, titleSource }),
  z.strictObject({ ...placement, kind: z.literal("divider") }),
]);
const ruled = { ...placement, rule: z.unknown().optional() };
const titled = {
  ...ruled,
  title: title.optional(),
  titleSource,
  description: help.optional(),
};
const shaped = { ...titled, children: nodeList };
const choice = {
  ...shaped,
  icon: z.enum(studioIcons).optional(),
  isDefault: z.boolean().optional(),
};
const responsive = {
  gap: z.enum(sizes).optional(),
  align: z.enum(["start", "center", "end", "stretch"]).optional(),
  border: z.boolean().optional(),
  tabletSpan: placement.span.optional(),
  mobileSpan: placement.span.optional(),
};
const scalar = z.union([
  z.string().max(studioLayoutLimits.label),
  z.number(),
  z.boolean(),
]);
const advancedNode = z.discriminatedUnion("kind", [
  z.strictObject({
    ...ruled,
    ...fields,
    kind: z.literal("field"),
    visibility: z.enum(["always", "view", "edit", "create"]).optional(),
  }),
  z.strictObject({
    ...shaped,
    kind: z.enum(legacyContainerKinds),
    appearance: z.strictObject(responsive).optional(),
  }),
  z.strictObject({
    ...shaped,
    kind: z.literal("collapse"),
    appearance: z
      .strictObject({
        ...responsive,
        initiallyCollapsed: z.boolean().optional(),
      })
      .optional(),
  }),
  z.strictObject({
    ...shaped,
    kind: z.enum(["navigation", "navGroup", "tabs", "tabContent"]),
  }),
  z.strictObject({ ...choice, kind: z.enum(["navItem", "tab"]) }),
  z.strictObject({ ...ruled, kind: z.enum(["heading", "navHeading"]), title, titleSource }),
  z.strictObject({ ...ruled, kind: z.enum(["divider", "navDivider"]) }),
  z.strictObject({
    ...ruled,
    kind: z.literal("space"),
    size: z.enum(sizes).optional(),
  }),
  z.strictObject({
    ...ruled,
    kind: z.literal("registered"),
    componentId: z.string().min(1).max(128),
    props: z
      .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/), scalar)
      .optional(),
  }),
]);

export type StudioLayoutIssue = {
  path: string;
  message: string;
  nodeId?: string;
};
type StudioLayoutDiagnostics = {
  warnings?: StudioLayoutIssue[];
  information?: StudioLayoutIssue[];
};
export type StudioLayoutValidation = StudioLayoutDiagnostics &
  (
    | { ok: true; layout: StudioLayout }
    | { ok: false; issues: StudioLayoutIssue[] }
  );

const navigationContent = new Set<StudioNodeKind>([
  "navGroup",
  "navItem",
  "navHeading",
  "navDivider",
]);
const ordinaryContent = new Set<StudioNodeKind>([
  "group",
  "section",
  "row",
  "column",
  "collapse",
  "heading",
  "divider",
  "field",
  "space",
  "registered",
]);

/** Same containment rules for the editor drop zones and the server validator. */
export function studioChildAllowed(
  parent: StudioNodeKind | "root",
  child: StudioNodeKind,
) {
  switch (parent) {
    case "root":
      return (
        ordinaryContent.has(child) || child === "navigation" || child === "tabs"
      );
    case "navigation":
    case "navGroup":
      return navigationContent.has(child);
    case "navItem":
      return (
        navigationContent.has(child) ||
        ordinaryContent.has(child) ||
        child === "tabs"
      );
    case "tabs":
      return child === "tab";
    case "tab":
      return child === "tabContent";
    case "tabContent":
    case "group":
    case "section":
    case "row":
    case "column":
    case "collapse":
      return ordinaryContent.has(child);
    default:
      return false;
  }
}

export function* walkStudioNodes(
  nodes: readonly StudioNode[],
  ancestors: readonly StudioContainerNode[] = [],
  prefix = "nodes",
): Generator<{
  node: StudioNode;
  ancestors: readonly StudioContainerNode[];
  path: string;
}> {
  for (const [index, node] of nodes.entries()) {
    const path = prefix + "." + index;
    yield { node, ancestors, path };
    if ("children" in node)
      yield* walkStudioNodes(
        node.children,
        [...ancestors, node],
        path + ".children",
      );
  }
}

export function studioFieldVisible(
  field: StudioField,
  node: StudioFieldNode,
  mode: StudioMode,
) {
  return (
    field.modes.includes(mode) &&
    (!node.visibility ||
      node.visibility === "always" ||
      node.visibility === mode)
  );
}

function propertyAllows(
  definition: StudioComponentProperty,
  value: StudioPropertyValue,
) {
  if (definition.type === "enum")
    return typeof value === "string" && definition.values?.includes(value);
  return definition.type === typeof value;
}

function viewLimit(
  candidate: number | undefined,
  defaults: number,
  max: number,
) {
  return Number.isInteger(candidate) && candidate! > 0
    ? Math.min(candidate!, max)
    : defaults;
}

/** Limits common to publication validation and interactive placement guards. */
export function studioLayoutBounds(
  view: Pick<StudioView, "limits">,
  schemaVersion: StudioLayout["schemaVersion"],
): { nodes: number; depth: number } {
  if (schemaVersion === 1) return studioLayoutLimits;
  return {
    nodes: viewLimit(
      view.limits?.nodes,
      studioV2Limits.nodes,
      maximumLimits.nodes,
    ),
    depth: viewLimit(
      view.limits?.depth,
      studioV2Limits.depth,
      maximumLimits.depth,
    ),
  };
}

export function validateStudioLayout(
  view: StudioView,
  input: unknown,
  mode: "draft" | "publish" = "publish",
): StudioLayoutValidation {
  const issues: StudioLayoutIssue[] = [];
  const warnings: StudioLayoutIssue[] = [];
  const report = (
    target: StudioLayoutIssue[],
    path: string,
    message: string,
    nodeId?: string,
  ) => target.push({ path, message, ...(nodeId ? { nodeId } : {}) });
  const strictPublish = mode === "publish";
  const old = versionOne.safeParse(input);
  const extended = old.success ? null : versionTwo.safeParse(input);
  if (!old.success && !extended?.success)
    return {
      ok: false,
      issues: [
        { path: "layout", message: "Invalid or unsupported layout document." },
      ],
    };

  const schemaVersion = old.success ? 1 : 2;
  const isV2 = schemaVersion === 2;
  const layoutType = extended?.success ? extended.data.layoutType : undefined;
  if (layoutType && !view.layoutTypes?.includes(layoutType))
    return {
      ok: false,
      issues: [
        {
          path: "layout.layoutType",
          message: "This view does not support this layout type.",
        },
      ],
    };

  const fields = new Map(view.fields.map((field) => [field.id, field]));
  const sources = new Map(
    view.conditionSources?.map((source) => [source.id, source]),
  );
  const components = new Map(
    view.complexComponents?.map((component) => [component.id, component]),
  );
  const modes = view.modes ?? ["view", "edit"];
  const limit = studioLayoutBounds(view, schemaVersion);
  const ids = new Set<string>();
  const componentUses = new Set<string>();
  const placed = new Map<
    string,
    { node: StudioFieldNode; guarded: boolean; path: string }
  >();
  let count = 0;
  let lengthExceeded = false;

  function parseNodes(
    values: unknown[],
    path: string,
    depth: number,
    parent: StudioNodeKind | "root",
    guarded: boolean,
  ): StudioNode[] {
    if (depth > limit.depth && values.length) {
      report(issues, path, "Layout nesting limit exceeded.");
      return [];
    }
    const nodes: StudioNode[] = [];
    for (const [index, raw] of values.entries()) {
      if (++count > limit.nodes) {
        if (!lengthExceeded)
          report(issues, "nodes", "Layout component limit exceeded.");
        lengthExceeded = true;
        break;
      }
      const nodePath = path + "." + index;
      const parsed = (isV2 ? advancedNode : legacyNode).safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          report(
            issues,
            [nodePath, ...issue.path].join("."),
            "Invalid component or property.",
          );
        continue;
      }
      const { id, kind } = parsed.data;
      if (ids.has(id)) report(issues, nodePath, "Duplicate component ID.", id);
      ids.add(id);
      if (isV2 && !studioChildAllowed(parent, kind))
        report(
          issues,
          nodePath,
          "This component cannot be placed in this parent.",
          id,
        );
      const rawRule = "rule" in parsed.data ? parsed.data.rule : undefined;
      const rule =
        rawRule === undefined
          ? undefined
          : parseStudioCondition(rawRule, sources);
      if (rule === null)
        report(
          issues,
          nodePath + ".rule",
          "Invalid condition or unavailable source.",
          id,
        );
      const { rule: _rule, ...safeProps } =
        parsed.data as typeof parsed.data & { rule?: unknown };
      const ruleProp = rule ? { rule } : {};
      const conditional = guarded || !!rule;
      const node: StudioNode =
        "children" in safeProps
          ? {
              ...safeProps,
              ...ruleProp,
              children: parseNodes(
                safeProps.children,
                nodePath + ".children",
                depth + 1,
                kind,
                conditional,
              ),
            }
          : { ...safeProps, ...ruleProp };

      if (node.kind === "field") {
        const field = fields.get(node.fieldId);
        if (!field) report(issues, nodePath, "Unknown field.", id);
        else {
          if (!field.allowedSpans.includes(node.span))
            report(
              issues,
              nodePath,
              "This field does not support the selected width.",
              id,
            );
          if (
            isV2 &&
            !modes.some((mode) => studioFieldVisible(field, node, mode))
          )
            report(
              issues,
              nodePath,
              "This field is unavailable in the selected mode.",
              id,
            );
          if (isV2 && field.status === "deprecated")
            report(warnings, nodePath, "This field is deprecated.", id);
        }
        if (placed.has(node.fieldId))
          report(issues, nodePath, "Field already placed.", id);
        placed.set(node.fieldId, {
          node,
          guarded: conditional,
          path: nodePath,
        });
      } else if (node.kind === "registered") {
        const registered = components.get(node.componentId);
        if (
          !registered ||
          !registered.entities.includes(view.entity) ||
          !registered.views.includes(view.key) ||
          !registered.modes.some((mode) => modes.includes(mode))
        ) {
          report(
            issues,
            nodePath,
            "This registered component is unavailable in this view.",
            id,
          );
        } else {
          if (!registered.repeatable && componentUses.has(registered.id))
            report(
              issues,
              nodePath,
              "This registered component can only be placed once.",
              id,
            );
          componentUses.add(registered.id);
          if (node.span < registered.minSpan)
            report(
              issues,
              nodePath,
              "This registered component needs a wider placement.",
              id,
            );
          const props = node.props ?? {};
          for (const [key, value] of Object.entries(props)) {
            const definition = Object.hasOwn(registered.properties, key)
              ? registered.properties[key]
              : undefined;
            if (!definition || !propertyAllows(definition, value))
              report(
                issues,
                nodePath + ".props." + key,
                "Invalid registered component setting.",
                id,
              );
          }
          if (strictPublish)
            for (const [key, definition] of Object.entries(
              registered.properties,
            )) {
              if (definition.required && !Object.hasOwn(props, key))
                report(
                  issues,
                  nodePath + ".props." + key,
                  "A registered component setting is required.",
                  id,
                );
            }
          if (registered.status === "deprecated")
            report(
              warnings,
              nodePath,
              "This registered component is deprecated.",
              id,
            );
        }
      } else if (isV2 && "children" in node) {
        if (
          strictPublish &&
          (node.kind === "navItem" ||
            node.kind === "navGroup" ||
            node.kind === "tab") &&
          !node.title
        )
          report(
            issues,
            nodePath + ".title",
            "A navigation item, group, or tab needs a label.",
            id,
          );
        if (
          node.kind === "tab" &&
          (node.children.length > 1 || (strictPublish && !node.children.length))
        )
          report(
            issues,
            nodePath,
            "A tab needs exactly one content region.",
            id,
          );
        if (
          (node.kind === "group" ||
            node.kind === "section" ||
            node.kind === "collapse") &&
          node.children.length === 0
        )
          report(warnings, nodePath, "This group has no content.", id);
        if (
          node.kind === "tab" &&
          !node.children.some(
            (item) => "children" in item && item.children.length,
          )
        )
          report(warnings, nodePath, "This tab has no content.", id);
      }
      nodes.push(node);
    }
    return nodes;
  }

  const nodes = parseNodes(
    old.success ? old.data.nodes : extended!.data!.nodes,
    "nodes",
    1,
    "root",
    false,
  );
  const layout: StudioLayout = {
    schemaVersion,
    ...(layoutType ? { layoutType } : {}),
    nodes,
  };
  if (
    new TextEncoder().encode(JSON.stringify(layout)).byteLength >
    studioLayoutLimits.bytes
  )
    report(issues, "layout", "Layout size limit exceeded.");

  if (layoutType) {
    const structure = [...walkStudioNodes(nodes)];
    const rootKind =
      layoutType === "form"
        ? null
        : layoutType === "tabs"
          ? "tabs"
          : "navigation";
    const rooted = rootKind
      ? nodes.length === 1 && nodes[0]?.kind === rootKind
      : nodes.every((node) => ordinaryContent.has(node.kind));
    if (!rooted && (strictPublish || nodes.length > 0))
      report(
        issues,
        "nodes",
        "The root structure does not match the layout type.",
      );
    const tabContainers = structure.filter(({ node }) => node.kind === "tabs");
    if (layoutType === "tree" && tabContainers.length)
      report(
        issues,
        "nodes",
        "Select a hybrid layout to include tabs in detail navigation.",
      );
    if (layoutType === "hybrid" && strictPublish && tabContainers.length === 0)
      report(
        issues,
        "nodes",
        "A hybrid layout needs tabs in at least one navigation entry.",
      );
    for (const entry of structure) {
      const { node, path } = entry;
      if (node.kind === "navItem" && "children" in node) {
        const tabs = node.children.filter(({ kind }) => kind === "tabs");
        if (tabs.length > 1)
          report(
            issues,
            path,
            "A navigation entry can have only one tab container.",
            node.id,
          );
      }
      if (node.kind !== "navigation" && node.kind !== "tabs") continue;
      const choices =
        node.kind === "tabs"
          ? structure.filter(
              (item) =>
                item.ancestors.at(-1)?.id === node.id &&
                item.node.kind === "tab",
            )
          : structure.filter(
              (item) =>
                item.ancestors.some(({ id }) => id === node.id) &&
                item.node.kind === "navItem",
            );
      if (
        strictPublish &&
        (!choices.length ||
          !choices.some(
            ({ node, ancestors }) =>
              !node.rule &&
              !ancestors
                .slice(
                  ancestors.findIndex(({ id }) => id === entry.node.id) + 1,
                )
                .some((ancestor) => ancestor.rule),
          ))
      )
        report(
          issues,
          path,
          "A navigation or tab container needs an always reachable entry.",
          node.id,
        );
      if (
        choices.filter(({ node }) => "children" in node && node.isDefault)
          .length > 1
      )
        report(
          issues,
          path,
          "Only one entry can be the default in this container.",
          node.id,
        );
    }
  }

  if (strictPublish) {
    for (const formMode of modes) {
      const required = new Set([
        ...view.fields
          .filter((field) => field.requiredIn.includes(formMode))
          .map(({ id }) => id),
        ...(view.conditionallyRequiredFields?.[formMode] ?? []),
      ]);
      for (const id of required) {
        const field = fields.get(id);
        const found = placed.get(id);
        if (
          !found ||
          !field ||
          found.guarded ||
          !studioFieldVisible(field, found.node, formMode)
        )
          report(
            issues,
            found?.path ?? "nodes",
            "Required field missing in " + formMode + ": " + id,
            found?.node.id,
          );
      }
    }
  }

  const diagnostics = warnings.length ? { warnings } : {};
  return issues.length
    ? { ok: false, issues, ...diagnostics }
    : { ok: true, layout, ...diagnostics };
}

/** Normalize a historical layout without modifying the persisted revision. */
export function migrateStudioLayout(
  view: StudioView,
  input: unknown,
  mode: "draft" | "publish" = "publish",
): StudioLayoutValidation {
  const original = validateStudioLayout(view, input, mode);
  if (!original.ok || original.layout.schemaVersion === 2) return original;
  if (!view.layoutTypes?.includes("form")) return original;
  const result = validateStudioLayout(
    view,
    {
      schemaVersion: 2,
      layoutType: "form",
      nodes: original.layout.nodes,
    },
    mode,
  );
  return result.ok
    ? {
        ...result,
        information: [
          {
            path: "layout",
            message: "Layout schema upgraded from version 1 to 2.",
          },
        ],
      }
    : result;
}

export {
  changeStudioLayoutType,
  cloneStudioBranch,
} from "./layout-operations.ts";
