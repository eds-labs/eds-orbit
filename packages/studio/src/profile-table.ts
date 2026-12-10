import type { EffectiveStudioProfilePolicy } from "./profile.ts";
import type { StudioTableLayout, StudioTablePreferences } from "./table.ts";

type StudioColumnLayout = StudioTableLayout["columns"][number];

export function profileTableLayout(
  base: StudioTableLayout,
  personal: StudioTableLayout,
  policy: EffectiveStudioProfilePolicy,
): StudioTableLayout {
  const baseColumns = new Map(
    base.columns.map((column) => [column.id, column]),
  );
  const personalColumns = new Map(
    personal.columns.map((column) => [column.id, column]),
  );
  const locked = new Set(policy.lockedNodeIds);
  const allowOwnColumns =
    policy.tableColumns && (policy.tableOrder || policy.tableWidths);
  const ids = [
    ...new Set(
      policy.tableOrder
        ? [...personalColumns.keys()]
            .filter(
              (id) =>
                !locked.has(id) && (baseColumns.has(id) || allowOwnColumns),
            )
            .concat([...baseColumns.keys()])
        : [...baseColumns.keys()].concat(
            allowOwnColumns ? [...personalColumns.keys()] : [],
          ),
    ),
  ];
  // Retain every locked column in its basis position.
  base.columns.forEach(({ id }, index) => {
    if (!locked.has(id)) return;
    ids.splice(ids.indexOf(id), 1);
    ids.splice(index, 0, id);
  });
  const columns = ids.flatMap((id): StudioColumnLayout[] => {
    const standard = baseColumns.get(id);
    const changed = personalColumns.get(id);
    const initial = standard ?? changed;
    if (!initial) return [];
    if (!changed || locked.has(id)) return [initial];
    return [
      {
        ...initial,
        ...(policy.tableColumns
          ? {
              visible: changed.visible,
              ...(changed.format !== undefined
                ? { format: changed.format }
                : {}),
              ...(changed.align !== undefined ? { align: changed.align } : {}),
            }
          : {}),
        width: policy.tableWidths ? changed.width : initial.width,
        pin: policy.tablePinning ? changed.pin : initial.pin,
      },
    ];
  });
  return {
    ...base,
    columns,
    options: policy.tableColumns ? personal.options : base.options,
    filters: policy.tableFilters ? personal.filters : base.filters,
    sorting: policy.tableSorting ? personal.sorting : base.sorting,
  };
}

export function profileTablePreferences(
  base: StudioTableLayout,
  preferences: StudioTablePreferences,
  policy: EffectiveStudioProfilePolicy,
): StudioTablePreferences {
  return {
    ...preferences,
    quick: preferences.quick
      ? profileTableLayout(base, preferences.quick, policy)
      : null,
    views: policy.tableViews
      ? preferences.views.map((view) => ({
          ...view,
          layout: profileTableLayout(base, view.layout, policy),
        }))
      : [],
    activeId: policy.tableViews ? preferences.activeId : null,
    defaultId: policy.tableViews ? preferences.defaultId : null,
  };
}

/** Keep dimensions previously saved under a more permissive policy. */
export function storeProfileTablePreferences(
  base: StudioTableLayout,
  next: StudioTablePreferences,
  previous: StudioTablePreferences | undefined,
  policy: EffectiveStudioProfilePolicy,
): StudioTablePreferences {
  if (!previous) return profileTablePreferences(base, next, policy);
  const before = new Map(previous.views.map((view) => [view.id, view.layout]));
  return {
    ...next,
    quick: next.quick
      ? profileTableLayout(previous.quick ?? base, next.quick, policy)
      : null,
    views: policy.tableViews
      ? next.views.map((view) => ({
          ...view,
          layout: profileTableLayout(
            before.get(view.id) ?? base,
            view.layout,
            policy,
          ),
        }))
      : previous.views,
    activeId: policy.tableViews ? next.activeId : previous.activeId,
    defaultId: policy.tableViews ? next.defaultId : previous.defaultId,
  };
}
