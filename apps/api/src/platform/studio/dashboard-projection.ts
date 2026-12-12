import {
  validateDashboardLayout,
  type DashboardLayout,
  type DashboardPersonalPolicy,
} from "../../../../../packages/studio/src/dashboard.ts";
import { DomainError } from "../shared.ts";
import { StudioLayoutError } from "./layouts.ts";

export function checkedDashboardLayout(
  dashboardId: string,
  input: unknown,
  mode: "publish" | "stored" = "publish",
) {
  const validated = validateDashboardLayout(dashboardId, input, mode);
  if (!validated.ok) throw new StudioLayoutError(validated.issues);
  return validated.layout;
}

type Section = DashboardLayout["sections"][number];
type Placement = Section["widgets"][number];

export function projectDashboardLayout(
  layout: DashboardLayout,
  allowed: ReadonlySet<string>,
): DashboardLayout {
  return {
    ...layout,
    sections: layout.sections.flatMap((section) => {
      const widgets = section.widgets.filter(({ widgetId }) =>
        allowed.has(widgetId),
      );
      return widgets.length || !section.widgets.length
        ? [{ ...section, widgets }]
        : [];
    }),
  };
}

export function onlyAvailablePlacements(
  layout: DashboardLayout,
  allowed: ReadonlySet<string>,
) {
  if (
    layout.sections.some((section) =>
      section.widgets.some(({ widgetId }) => !allowed.has(widgetId)),
    )
  )
    throw new DomainError("STUDIO_DASHBOARD_WIDGET_UNAVAILABLE", 403);
}

export function preserveUnavailablePlacements(
  submitted: DashboardLayout,
  current: DashboardLayout,
  allowed: ReadonlySet<string>,
) {
  const sections = submitted.sections.map((section) => ({
    ...section,
    widgets: [...section.widgets],
  }));
  const submittedById = new Map(
    sections.flatMap((section) =>
      section.widgets.map(({ id, widgetId }) => [id, widgetId]),
    ),
  );
  for (const { widgets } of current.sections) {
    for (const { id, widgetId } of widgets) {
      const proposed = submittedById.get(id);
      if (proposed && (proposed !== widgetId || !allowed.has(widgetId)))
        throw new DomainError("STUDIO_DASHBOARD_INSTANCE_CONFLICT", 409);
    }
  }
  for (const [sectionIndex, section] of current.sections.entries()) {
    const hidden = section.widgets.flatMap((widget, index) =>
      allowed.has(widget.widgetId) ? [] : [{ widget, index }],
    );
    if (!hidden.length) continue;
    let target = sections.find(({ id }) => id === section.id);
    if (!target) {
      target = { ...section, widgets: [] };
      sections.splice(sectionIndex, 0, target);
    }
    for (const { widget, index } of hidden)
      target.widgets.splice(index, 0, widget);
  }
  return checkedDashboardLayout(
    submitted.dashboardId,
    { ...submitted, sections },
    "stored",
  );
}

function placementMap(layout: DashboardLayout) {
  return new Map(
    layout.sections.flatMap((section) =>
      section.widgets.map(
        (widget) => [widget.id, { widget, sectionId: section.id }] as const,
      ),
    ),
  );
}

const equal = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

type Policy = DashboardPersonalPolicy & { lockedNodeIds?: readonly string[] };

export function dashboardPersonalChangeAllowed(
  base: DashboardLayout,
  changed: DashboardLayout,
  policy: Policy,
  standardWidget: (
    id: string,
  ) => Pick<Placement, "width" | "height" | "config"> | undefined,
) {
  const old = placementMap(base);
  const next = placementMap(changed);
  const added = [...next.keys()].filter((id) => !old.has(id));
  const removed = [...old.keys()].filter((id) => !next.has(id));
  if (!policy.widgetSelection && (added.length || removed.length)) return false;
  if (
    !policy.globalPlacement &&
    base.dashboardId === "orbit.home" &&
    added.length
  )
    return false;

  const metadata = ({ widgets: _placements, ...section }: Section) => section;
  if (
    !policy.dashboardSections &&
    !equal(base.sections.map(metadata), changed.sections.map(metadata))
  )
    return false;

  const sameRelativeOrder = (left: Section, right: Section | undefined) =>
    equal(
      left.widgets.filter(({ id }) => next.has(id)).map(({ id }) => id),
      right?.widgets.filter(({ id }) => old.has(id)).map(({ id }) => id) ?? [],
    );

  if (!policy.widgetPosition) {
    for (const [id, item] of old) {
      const nextItem = next.get(id);
      if (nextItem && nextItem.sectionId !== item.sectionId) return false;
    }
    for (const section of base.sections) {
      if (
        !sameRelativeOrder(
          section,
          changed.sections.find(({ id }) => id === section.id),
        )
      )
        return false;
    }
  }

  if (!policy.widgetConfig && !equal(base.filters, changed.filters))
    return false;
  for (const [id, { widget }] of next) {
    const original = old.get(id)?.widget;
    // An instance ID always denotes the same registered definition.
    if (original && original.widgetId !== widget.widgetId) return false;
    const defaults = original ?? standardWidget(widget.widgetId);
    if (!defaults) return false;
    if (
      !policy.widgetSize &&
      (defaults.width !== widget.width || defaults.height !== widget.height)
    )
      return false;
    if (!policy.widgetConfig && !equal(defaults.config, widget.config))
      return false;
  }

  for (const id of policy.lockedNodeIds ?? []) {
    const section = base.sections.find((entry) => entry.id === id);
    if (section) {
      const proposed = changed.sections.find((entry) => entry.id === id);
      if (!equal(section, proposed)) return false;
    }
    const original = old.get(id);
    if (!original) continue;
    if (!equal(original, next.get(id))) return false;
    const peers = base.sections.find(({ id }) => id === original.sectionId)!;
    const proposed = changed.sections.find(
      ({ id }) => id === original.sectionId,
    );
    if (!sameRelativeOrder(peers, proposed)) return false;
  }
  return true;
}
