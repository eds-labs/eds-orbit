import { z } from "zod";

export const studioSpans = [3, 4, 6, 8, 9, 12] as const;
export type StudioSpan = (typeof studioSpans)[number];
export type StudioMode = "view" | "edit";
export type StudioVisibility = "always" | StudioMode;
export type StudioText = Readonly<{ de: string; en: string }>;
export type StudioField = Readonly<{
  id: string;
  module: string;
  entity: string;
  label: StudioText;
  description?: StudioText;
  helpText?: StudioText;
  dataType: "string" | "reference" | "enum";
  control: "text" | "reference" | "select";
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

export const studioContainerKinds = [
  "group",
  "section",
  "row",
  "column",
] as const;
type ContainerKind = (typeof studioContainerKinds)[number];
type Placement = { id: string; span: StudioSpan };
export type StudioFieldNode = Placement & {
  kind: "field";
  fieldId: string;
  label?: string;
  helpText?: string;
  visibility?: StudioVisibility;
};
export type StudioNode =
  | StudioFieldNode
  | (Placement & {
      kind: ContainerKind;
      title?: string;
      children: StudioNode[];
    })
  | (Placement & { kind: "heading"; title: string })
  | (Placement & { kind: "divider" });

export type StudioLayout = { schemaVersion: 1; nodes: StudioNode[] };
export type StudioView = Readonly<{
  key: string;
  module: string;
  entity: string;
  label: StudioText;
  fields: readonly StudioField[];
  standardLayout: StudioLayout;
  /** Union of fields the owning domain could require in each supported mode. */
  conditionallyRequiredFields?: Partial<Record<StudioMode, readonly string[]>>;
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
] as const satisfies readonly {
  kind: StudioNode["kind"];
  label: StudioText;
  container: boolean;
  defaultSpan: StudioSpan;
}[];

export const studioLayoutLimits = {
  bytes: 48 * 1024,
  nodes: 100,
  depth: 6,
  label: 160,
  helpText: 500,
} as const;

const placement = {
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/),
  span: z.union(studioSpans.map((span) => z.literal(span))),
};
const title = z.string().trim().min(1).max(studioLayoutLimits.label);
const nodeList = z.array(z.unknown()).max(studioLayoutLimits.nodes);
const nodeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...placement,
    kind: z.literal("field"),
    fieldId: z.string().min(1).max(128),
    label: title.optional(),
    helpText: z.string().trim().max(studioLayoutLimits.helpText).optional(),
    visibility: z.enum(["always", "view", "edit"]).optional(),
  }),
  z.strictObject({
    ...placement,
    kind: z.enum(studioContainerKinds),
    title: title.optional(),
    children: nodeList,
  }),
  z.strictObject({ ...placement, kind: z.literal("heading"), title }),
  z.strictObject({ ...placement, kind: z.literal("divider") }),
]);
const versionOne = z.strictObject({
  schemaVersion: z.literal(1),
  nodes: nodeList,
});

export type StudioLayoutIssue = { path: string; message: string };
export type StudioLayoutValidation =
  | { ok: true; layout: StudioLayout }
  | { ok: false; issues: StudioLayoutIssue[] };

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

/** Interpret known versions here. Future migrations must run before strict validation. */
export function validateStudioLayout(
  view: StudioView,
  input: unknown,
  mode: "draft" | "publish" = "publish",
): StudioLayoutValidation {
  const issues: StudioLayoutIssue[] = [];
  const fail = (path: string, message: string) =>
    issues.push({ path, message });
  const root = versionOne.safeParse(input);
  if (!root.success) {
    return {
      ok: false,
      issues: root.error.issues.map((issue) => ({
        path: issue.path.join(".") || "layout",
        message: "Invalid or unsupported layout document.",
      })),
    };
  }
  const fields = new Map(view.fields.map((field) => [field.id, field]));
  const placed = new Map<string, StudioFieldNode>();
  const ids = new Set<string>();
  let count = 0;
  let lengthExceeded = false;

  function parseNodes(
    values: unknown[],
    path: string,
    depth: number,
  ): StudioNode[] {
    if (depth > studioLayoutLimits.depth && values.length) {
      fail(path, "Layout nesting limit exceeded.");
      return [];
    }
    const nodes: StudioNode[] = [];
    for (const [index, raw] of values.entries()) {
      if (++count > studioLayoutLimits.nodes) {
        if (!lengthExceeded) fail("nodes", "Layout component limit exceeded.");
        lengthExceeded = true;
        break;
      }
      const nodePath = path + "." + index;
      const parsed = nodeSchema.safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          fail(
            [nodePath, ...issue.path].join("."),
            "Invalid component or property.",
          );
        continue;
      }
      const node = parsed.data;
      if (ids.has(node.id)) fail(nodePath, "Duplicate component ID.");
      ids.add(node.id);
      if (node.kind === "field") {
        const field = fields.get(node.fieldId);
        if (!field) fail(nodePath, "Unknown field.");
        else if (!field.allowedSpans.includes(node.span))
          fail(nodePath, "This field does not support the selected width.");
        if (placed.has(node.fieldId)) fail(nodePath, "Field already placed.");
        placed.set(node.fieldId, node);
      }
      nodes.push(
        "children" in node
          ? {
              ...node,
              children: parseNodes(
                node.children,
                nodePath + ".children",
                depth + 1,
              ),
            }
          : node,
      );
    }
    return nodes;
  }

  const layout: StudioLayout = {
    schemaVersion: 1,
    nodes: parseNodes(root.data.nodes, "nodes", 1),
  };
  if (
    new TextEncoder().encode(JSON.stringify(layout)).byteLength >
    studioLayoutLimits.bytes
  )
    fail("layout", "Layout size limit exceeded.");
  if (mode === "publish") {
    for (const formMode of ["view", "edit"] as const) {
      const conditional = view.conditionallyRequiredFields?.[formMode] ?? [];
      for (const field of view.fields) {
        if (
          !field.requiredIn.includes(formMode) &&
          !conditional.includes(field.id)
        )
          continue;
        const node = placed.get(field.id);
        if (!node || !studioFieldVisible(field, node, formMode))
          fail(
            "nodes",
            "Required field missing in " + formMode + ": " + field.id,
          );
      }
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, layout };
}
