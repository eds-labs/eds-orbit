import {
  type StudioLayout,
  type StudioLayoutIssue,
  type StudioNode,
  type StudioView,
  migrateStudioLayout,
  validateStudioLayout,
  walkStudioNodes,
} from "./layout.ts";

export type StudioPersonalFormPolicy = Readonly<{
  personalForm: boolean;
  fieldOrder: boolean;
  optionalVisibility: boolean;
  tabOrder: boolean;
  customGroups: boolean;
  lockedNodeIds: readonly string[];
}>;

type Place =
  ReturnType<typeof indexLayout> extends Map<string, infer T> ? T : never;

function indexLayout(layout: StudioLayout) {
  return new Map(
    Array.from(walkStudioNodes(layout.nodes), (entry) => [
      entry.node.id,
      { ...entry, parent: entry.ancestors.at(-1)?.id ?? null },
    ]),
  );
}

/** JSONB may reorder object keys. Preserve meaningful array order. */
export function stableStudioJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}

function equivalent(left: unknown, right: unknown): boolean {
  return stableStudioJson(left) === stableStudioJson(right);
}

function properties(node: StudioNode, includeWidth: boolean) {
  const {
    children: _children,
    span,
    visibility,
    props,
    appearance,
    isDefault,
    ...protectedProperties
  } = node as StudioNode & {
    children?: StudioNode[];
    visibility?: string;
    props?: object;
    appearance?: object;
    isDefault?: boolean;
  };
  return {
    ...protectedProperties,
    ...(includeWidth ? { span } : {}),
    ...(visibility && visibility !== "always" ? { visibility } : {}),
    ...(props && Object.keys(props).length ? { props } : {}),
    ...(appearance && Object.keys(appearance).length ? { appearance } : {}),
    ...(isDefault ? { isDefault: true } : {}),
  };
}

function conditionalAncestors(entry: Place) {
  return entry.ancestors.filter(({ rule }) => rule).map(({ id }) => id);
}

function personallyOptional(view: StudioView, fieldId: string): boolean {
  const definition = view.fields.find((field) => field.id === fieldId);
  return Boolean(
    definition &&
    definition.status === "active" &&
    definition.requiredIn.length === 0 &&
    !Object.values(view.conditionallyRequiredFields ?? {}).some((ids) =>
      ids.includes(fieldId),
    ),
  );
}

function childIds(layout: StudioLayout) {
  const result = new Map<string | null, string[]>();
  result.set(
    null,
    layout.nodes.map(({ id }) => id),
  );
  for (const { node } of walkStudioNodes(layout.nodes)) {
    if ("children" in node)
      result.set(
        node.id,
        node.children.map(({ id }) => id),
      );
  }
  return result;
}

/**
 * Puck assigns a new instance ID when a hidden field is inserted again.
 * Restore that field's canonical instance and properties from the base.
 */
function restoreKnownFieldInstances(
  view: StudioView,
  base: StudioLayout,
  candidate: StudioLayout,
  policy: StudioPersonalFormPolicy,
): StudioLayout {
  if (!policy.optionalVisibility) return candidate;
  const originals = indexLayout(base);
  const originalFields = new Map(
    Array.from(originals.values()).flatMap(({ node }) =>
      node.kind === "field" ? [[node.fieldId, node] as const] : [],
    ),
  );
  const presented = indexLayout(candidate);
  const restored = new Map<string, StudioNode>();
  for (const { node } of presented.values()) {
    if (
      node.kind !== "field" ||
      originals.has(node.id) ||
      node.rule ||
      node.label ||
      node.helpText ||
      (node.visibility && node.visibility !== "always") ||
      !personallyOptional(view, node.fieldId)
    )
      continue;
    const source = originalFields.get(node.fieldId);
    if (source && !presented.has(source.id)) {
      restored.set(node.id, {
        ...source,
        span: policy.fieldOrder ? node.span : source.span,
      });
    }
  }
  if (!restored.size) return candidate;
  function branch(nodes: StudioNode[]): StudioNode[] {
    return nodes.map((node) =>
      "children" in node
        ? { ...node, children: branch(node.children) }
        : (restored.get(node.id) ?? node),
    );
  }
  return { ...candidate, nodes: branch(candidate.nodes) };
}

export type StudioPersonalFormValidation =
  | { ok: true; layout: StudioLayout }
  | { ok: false; issues: readonly StudioLayoutIssue[] };

/** A private variant may only express edits allowed against its effective base. */
export function validateStudioPersonalForm(
  view: StudioView,
  base: StudioLayout,
  input: unknown,
  policy: StudioPersonalFormPolicy,
): StudioPersonalFormValidation {
  const issues: StudioLayoutIssue[] = [];
  if (!policy.personalForm)
    return {
      ok: false,
      issues: [{ path: "layout", message: "Personal layouts are disabled." }],
    };
  const validated = validateStudioLayout(view, input, "publish");
  if (!validated.ok) return validated;
  const layout = restoreKnownFieldInstances(
    view,
    base,
    validated.layout,
    policy,
  );
  if (
    layout.schemaVersion !== base.schemaVersion ||
    layout.layoutType !== base.layoutType
  )
    return {
      ok: false,
      issues: [
        { path: "layout", message: "Keep the layout type of the base." },
      ],
    };

  const originals = indexLayout(base);
  const changes = indexLayout(layout);
  const originalChildren = childIds(base);
  const changedChildren = childIds(layout);
  const locked = new Set(policy.lockedNodeIds);

  const protectedAncestors = new Set(
    [...locked].flatMap((id) =>
      (originals.get(id)?.ancestors ?? []).map((node) => node.id),
    ),
  );
  function inLockedArea(entry: Place) {
    return (
      locked.has(entry.node.id) ||
      entry.ancestors.some(({ id }) => locked.has(id))
    );
  }
  function report(entry: Place, message: string) {
    issues.push({ path: entry.path, nodeId: entry.node.id, message });
  }

  for (const [id, before] of originals) {
    const after = changes.get(id);
    const isLocked = inLockedArea(before);
    if (!after) {
      if (
        isLocked ||
        !policy.optionalVisibility ||
        before.node.kind !== "field" ||
        !personallyOptional(view, before.node.fieldId)
      )
        report(before, "This layout item must remain visible.");
      continue;
    }

    const allowFieldMove =
      policy.fieldOrder && before.node.kind === "field" && !isLocked;
    // Changes to a node's behavior (including conditional visibility, component
    // arguments, registered binding and labels) belong to the shared layout.
    if (
      !equivalent(
        properties(before.node, !allowFieldMove),
        properties(after.node, !allowFieldMove),
      )
    )
      report(after, "Only approved placement changes may be saved here.");

    if (
      before.parent !== after.parent &&
      (!allowFieldMove ||
        inLockedArea(after) ||
        !equivalent(conditionalAncestors(before), conditionalAncestors(after)))
    )
      report(after, "This layout item cannot be moved to that area.");

    if (isLocked || protectedAncestors.has(id)) {
      const index = originalChildren.get(before.parent)?.indexOf(id);
      const newIndex = changedChildren.get(after.parent)?.indexOf(id);
      if (before.parent !== after.parent || index !== newIndex)
        report(after, "This locked layout area cannot be moved.");
    }
  }

  for (const [id, added] of changes) {
    if (originals.has(id)) continue;
    const { node, parent } = added;
    const newGroup =
      policy.customGroups &&
      (node.kind === "group" ||
        node.kind === "tab" ||
        (node.kind === "tabContent" &&
          parent !== null &&
          !originals.has(parent)));
    const newField =
      policy.optionalVisibility &&
      node.kind === "field" &&
      personallyOptional(view, node.fieldId) &&
      ![...originals.values()].some(
        (original) =>
          original.node.kind === "field" &&
          original.node.fieldId === node.fieldId,
      );
    const behavioralChange =
      node.rule ||
      ("isDefault" in node && node.isDefault) ||
      (node.kind === "field" &&
        (node.label || node.helpText || node.visibility));
    if (inLockedArea(added) || behavioralChange || (!newGroup && !newField))
      report(added, "This layout item cannot be added to a personal variant.");
  }

  for (const [parent, beforeIds] of originalChildren) {
    const stableIds = new Set(
      beforeIds.filter((id) => {
        const before = originals.get(id)!;
        const after = changes.get(id);
        return (
          after?.parent === parent &&
          !(before.node.kind === "field" && policy.fieldOrder) &&
          !(before.node.kind === "tab" && policy.tabOrder)
        );
      }),
    );
    const before = beforeIds.filter((id) => stableIds.has(id));
    const after = changedChildren
      .get(parent)
      ?.filter((id) => stableIds.has(id));
    if (after && !equivalent(before, after)) {
      const item = changes.get(
        after.find((id, index) => id !== before[index])!,
      );
      if (item) report(item, "The order of this layout area is fixed.");
    }
  }

  if (issues.length) return { ok: false, issues };
  return layout === validated.layout
    ? validated
    : validateStudioLayout(view, layout, "publish");
}

/**
 * Reapply changed child sequences when the shared parent is unchanged or
 * has new children appended. Width changes still require the original width.
 * All other properties and branches come from the current shared base.
 */
export function rebaseStudioPersonalForm(
  view: StudioView,
  previousBase: StudioLayout,
  personal: StudioLayout,
  currentBase: StudioLayout,
  policy: StudioPersonalFormPolicy,
): StudioLayout | null {
  if (
    previousBase.schemaVersion === 1 &&
    personal.schemaVersion === 1 &&
    currentBase.schemaVersion === 2 &&
    currentBase.layoutType === "form"
  ) {
    const previous = migrateStudioLayout(view, previousBase, "draft");
    const personalized = migrateStudioLayout(view, personal, "draft");
    if (
      !previous.ok ||
      !personalized.ok ||
      previous.layout.schemaVersion !== 2 ||
      personalized.layout.schemaVersion !== 2
    )
      return null;
    return rebaseStudioPersonalForm(
      view, previous.layout, personalized.layout, currentBase, policy,
    );
  }
  if (
    previousBase.schemaVersion !== currentBase.schemaVersion ||
    previousBase.layoutType !== currentBase.layoutType
  )
    return null;
  const original = indexLayout(previousBase);
  const personalIndex = indexLayout(personal);
  const current = indexLayout(currentBase);
  const originalChildren = childIds(previousBase);
  const personalChildren = childIds(personal);
  const currentChildren = childIds(currentBase);
  const changedRegions = new Map<string | null, string[]>();
  for (const [id, personalized] of personalChildren) {
    const before = originalChildren.get(id);
    if (equivalent(before, personalized)) continue;
    const fresh = currentChildren.get(id);
    if (equivalent(before, fresh)) {
      changedRegions.set(id, personalized);
      continue;
    }
    if (
      !before ||
      !fresh ||
      !before.every((nodeId, index) => fresh[index] === nodeId)
    )
      return null;
    const appended = fresh.slice(before.length);
    if (appended.some((nodeId) => original.has(nodeId))) return null;
    changedRegions.set(id, [...personalized, ...appended]);
  }
  const spans = new Map<string, StudioNode["span"]>();
  for (const [id, { node }] of personalIndex) {
    const before = original.get(id)?.node;
    const fresh = current.get(id)?.node;
    if (before && node.span !== before.span) {
      if (!fresh || fresh.kind !== before.kind || fresh.span !== before.span)
        return null;
      spans.set(id, node.span);
    }
    if (!before && fresh) return null;
  }

  const visited = new Set<string>();
  function build(ids: readonly string[]): StudioNode[] | null {
    const result: StudioNode[] = [];
    for (const id of ids) {
      const node =
        current.get(id)?.node ??
        (!original.has(id) ? personalIndex.get(id)?.node : undefined);
      if (!node || visited.has(id)) return null;
      visited.add(id);
      const next = { ...node, span: spans.get(id) ?? node.span };
      if ("children" in next) {
        const children = build(
          changedRegions.get(id) ?? currentChildren.get(id) ?? [],
        );
        if (!children) return null;
        next.children = children;
      }
      result.push(next);
    }
    return result;
  }

  const nodes = build(
    changedRegions.get(null) ?? currentBase.nodes.map(({ id }) => id),
  );
  if (!nodes) return null;
  const validated = validateStudioPersonalForm(
    view,
    currentBase,
    { ...currentBase, nodes },
    policy,
  );
  return validated.ok ? validated.layout : null;
}
