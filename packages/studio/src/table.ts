import { z } from "zod";
import { isErpCountryCode } from "../../module-contracts/src/countries.ts";
import { isInventoryManufacturerPartNumber } from "../../module-contracts/src/inventory-identities.ts";
import { languageCode } from "../../schemas/src/project-settings.ts";
import type { StudioText } from "./layout.ts";

export const studioTableRenderers = [
  "text",
  "multiline",
  "integer",
  "decimal",
  "quantity",
  "currency",
  "percent",
  "date",
  "dateTime",
  "boolean",
  "status",
  "badge",
  "tags",
  "image",
  "icon",
  "reference",
  "user",
  "calculated",
  "composite",
  "actions",
] as const;
export const studioTableDensities = [
  "compact",
  "normal",
  "comfortable",
] as const;
export const studioTableDirections = ["asc", "desc"] as const;
export const studioTableFilterOperators = [
  "equals",
  "contains",
  "in",
  "between",
] as const;
export type StudioTableRenderer = (typeof studioTableRenderers)[number];
export type StudioTableDensity = (typeof studioTableDensities)[number];
export type StudioTableDirection = (typeof studioTableDirections)[number];
export type StudioTableFilterOperator =
  (typeof studioTableFilterOperators)[number];
export type StudioTableAccess = {
  permission?: string;
  requiresPermissions?: readonly string[];
  license?: string;
};

export const studioTableFormats = [
  "default",
  "truncate",
  "wrap",
  "short",
  "long",
  "small",
  "medium",
  "number",
] as const;
export type StudioTableFormat = (typeof studioTableFormats)[number];

export type StudioTableColumn = StudioTableAccess & {
  id: string;
  tableId: string;
  fieldId?: string;
  label: StudioText;
  description: StudioText;
  category: StudioText;
  dataType: StudioTableRenderer;
  renderer: StudioTableRenderer;
  sample: string | number | boolean | readonly string[] | null;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  defaultPosition: number;
  defaultVisible: boolean;
  sortable: boolean;
  filterable: boolean;
  fixable: boolean;
  exportable: boolean;
  formats: readonly StudioTableFormat[];
  protected?: boolean;
  introducedIn: number;
  /** A newly registered optional column can be enabled in preexisting layouts. */
  appendToStoredLayouts?: boolean;
  status: "active" | "deprecated";
};

export type StudioTableFilter = StudioTableAccess & {
  id: string;
  label: StudioText;
  group: string;
  queryKey: string;
  dataType:
    | "text"
    | "enum"
    | "boolean"
    | "number"
    | "date"
    | "category"
    | "reference"
    | "references"
    | "native";
  operators: readonly StudioTableFilterOperator[];
  values?: readonly string[];
  dataSource?: string;
  standardVisible: boolean;
  protected?: boolean;
  nativeOnly?: boolean;
  maxLength?: number;
  valueFormat?: "country" | "customs" | "language" | "manufacturerPartNumber";
};

export type StudioTableSort = StudioTableAccess & {
  id: string;
  queryKey: string;
  label: StudioText;
  directions: readonly StudioTableDirection[];
};

export type StudioTableAction = StudioTableAccess & {
  id: string;
  label: StudioText;
  protected: boolean;
  placement: "row" | "selection" | "table";
};

const layoutsPerUser = 12;
const studioId = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,119}$/);
const readableText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]+$/u);
const columnState = z.strictObject({
  id: studioId,
  visible: z.boolean(),
  width: z.int().min(60).max(1000),
  pin: z.enum(["left", "right"]).optional(),
  format: z.enum(studioTableFormats).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  label: readableText(100).optional(),
  sortable: z.boolean().optional(),
  filterable: z.boolean().optional(),
});
const filterNumber = z
  .number()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const filterOperand = z.union([
  readableText(500),
  filterNumber,
  z.boolean(),
  z
    .array(z.union([readableText(500), filterNumber]))
    .min(1)
    .max(50),
]);
const filterState = z.strictObject({
  id: studioId,
  visible: z.boolean(),
  value: z
    .strictObject({
      operator: z.enum(studioTableFilterOperators),
      value: filterOperand,
    })
    .optional(),
});
const sortState = z.strictObject({
  id: studioId,
  direction: z.enum(studioTableDirections),
});
const optionsState = z.strictObject({
  density: z.enum(studioTableDensities),
  striped: z.boolean(),
  gridLines: z.boolean(),
  stickyHeader: z.boolean(),
  rowHeight: z.enum(["short", "normal", "tall"]).optional(),
});
const tableLayoutSchema = z.strictObject({
  tableId: studioId,
  schemaVersion: z.literal(1),
  columns: z.array(columnState).min(1).max(100),
  sorting: z.array(sortState).max(8),
  filters: z.array(filterState).max(64),
  options: optionsState,
});
const personalId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/);
const preferencesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  activeId: personalId.nullable(),
  defaultId: personalId.nullable(),
  quick: tableLayoutSchema.nullable(),
  views: z
    .array(
      z.strictObject({
        id: personalId,
        name: readableText(100),
        layout: tableLayoutSchema,
      }),
    )
    .max(layoutsPerUser),
});

export {
  tableLayoutSchema as studioTableLayoutSchema,
  preferencesSchema as studioTablePreferencesSchema,
};

export type StudioTableLayout = z.infer<typeof tableLayoutSchema>;
export type StudioTableColumnState = z.infer<typeof columnState>;
export type StudioTableFilterState = z.infer<typeof filterState>;
export type StudioTableOptions = z.infer<typeof optionsState>;
export type StudioTablePreferences = z.infer<typeof preferencesSchema>;
export const emptyStudioTablePreferences = {
  schemaVersion: 1,
  activeId: null,
  defaultId: null,
  quick: null,
  views: [],
} satisfies StudioTablePreferences;
export const studioTableDefaultOptions = {
  density: "normal",
  striped: false,
  gridLines: true,
  stickyHeader: false,
} satisfies StudioTableOptions;

export type StudioTableDefinition = {
  id: string;
  viewKey: string;
  module: string;
  entity: string;
  label: StudioText;
  adapterId: string;
  permission: string;
  writePermission: string;
  license?: string;
  legacyPreferenceId?: string;
  schemaVersion: 1;
  columns: readonly StudioTableColumn[];
  filters: readonly StudioTableFilter[];
  sorts: readonly StudioTableSort[];
  standardLayout: StudioTableLayout;
  pagination: {
    mode: "server" | "embedded";
    pageSize: number;
    maxPageSize: number;
  };
  rowSelection: "none" | "single" | "multiple";
  actions: readonly StudioTableAction[];
  features: {
    pinning: boolean;
    densities: readonly StudioTableDensity[];
    multipleSort: boolean;
    exports: readonly string[];
  };
  filterRules?: readonly StudioTableFilterRule[];
};
type StudioTableFilterRule = {
  id: string;
  ifValue?: string | boolean;
  requires?: string;
  excludes?: string;
};
export type StudioTableValidationMode = "draft" | "publish" | "stored";
export type StudioTableIssue = { path: string; message: string };
export type StudioTableLayoutResult =
  | { ok: true; layout: StudioTableLayout }
  | { ok: false; issues: StudioTableIssue[] };
export type StudioTablePreferencesResult =
  | { ok: true; preferences: StudioTablePreferences }
  | { ok: false; issues: StudioTableIssue[] };

function structIssues(error: z.ZodError): StudioTableIssue[] {
  return error.issues.map(({ path, message }) => ({
    path: path.join("."),
    message,
  }));
}

function duplicateIds(
  items: readonly { id: string }[],
  path: string,
  issues: StudioTableIssue[],
) {
  const ids = new Set<string>();
  for (const [index, { id }] of items.entries()) {
    if (ids.has(id))
      issues.push({
        path: `${path}.${index}.id`,
        message: "Duplicate identifier",
      });
    ids.add(id);
  }
  return ids;
}

function columnAllowed(
  column: StudioTableColumn,
  state: StudioTableColumnState,
  def: StudioTableDefinition,
) {
  return (
    state.width >= column.minWidth &&
    state.width <= column.maxWidth &&
    (!column.protected || state.visible) &&
    (!state.pin || (column.fixable && def.features.pinning)) &&
    (!state.format || column.formats.includes(state.format)) &&
    (state.sortable !== true || column.sortable) &&
    (state.filterable !== true || column.filterable)
  );
}

function singleFilterValue(
  filter: StudioTableFilter,
  value: string | number | boolean,
): boolean {
  if (filter.dataType === "boolean") return typeof value === "boolean";
  if (filter.dataType === "number") return typeof value === "number";
  if (typeof value !== "string") return false;
  if (filter.dataType === "enum")
    return filter.values?.includes(value) ?? false;
  if (filter.dataType === "date") return z.iso.date().safeParse(value).success;
  if (
    filter.dataType === "category" &&
    (value === "all" || value === "uncategorized")
  )
    return true;
  if (
    filter.dataType === "reference" ||
    filter.dataType === "references" ||
    filter.dataType === "category"
  )
    return z.uuid().safeParse(value).success;
  if (filter.valueFormat === "country") return isErpCountryCode(value);
  if (filter.valueFormat === "customs")
    return /^[A-Z0-9][A-Z0-9 .-]{0,39}$/.test(value);
  if (filter.valueFormat === "language")
    return languageCode.safeParse(value).success;
  if (filter.valueFormat === "manufacturerPartNumber")
    return isInventoryManufacturerPartNumber(value);
  return (
    filter.dataType === "text" && value.length <= (filter.maxLength ?? 500)
  );
}

function filterValueAllowed(
  filter: StudioTableFilter,
  state: StudioTableFilterState,
): boolean {
  if (!state.value) return true;
  const { operator, value } = state.value;
  if (filter.nativeOnly || !filter.operators.includes(operator)) return false;
  if (operator === "in" || operator === "between") {
    if (
      !Array.isArray(value) ||
      !value.every((item) => singleFilterValue(filter, item))
    )
      return false;
    if (operator === "in") return new Set(value).size === value.length;
    const [from, to] = value;
    return value.length === 2 && typeof from === typeof to && from <= to;
  }
  return !Array.isArray(value) && singleFilterValue(filter, value);
}

/** Values are capability IDs mapped by the owning view to its existing query contract. */
export function studioTableFilterValues(
  layout: StudioTableLayout,
): Record<string, z.infer<typeof filterOperand>> {
  return Object.fromEntries(
    layout.filters.flatMap(({ id, value }) =>
      value ? [[id, value.value]] : [],
    ),
  );
}

function checkFilterDependencies(
  def: StudioTableDefinition,
  layout: StudioTableLayout,
) {
  const values = studioTableFilterValues(layout);
  return (def.filterRules ?? []).filter(
    ({ id, ifValue, requires, excludes }) =>
      Object.hasOwn(values, id) &&
      (ifValue === undefined || values[id] === ifValue) &&
      ((requires !== undefined && !Object.hasOwn(values, requires)) ||
        (excludes !== undefined && Object.hasOwn(values, excludes))),
  );
}

/** Stored layouts preserve placement order and omit capabilities that have been retired. */
export function validateStudioTableLayout(
  def: StudioTableDefinition,
  input: unknown,
  mode: StudioTableValidationMode = "publish",
): StudioTableLayoutResult {
  const parsed = tableLayoutSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: structIssues(parsed.error) };
  const data = parsed.data;
  const issues: StudioTableIssue[] = [];
  const stored = mode === "stored";
  if (data.tableId !== def.id)
    issues.push({
      path: "tableId",
      message: "Layout belongs to another table",
    });
  duplicateIds(data.columns, "columns", issues);
  duplicateIds(data.sorting, "sorting", issues);
  duplicateIds(data.filters, "filters", issues);

  const columns = new Map(def.columns.map((column) => [column.id, column]));
  const keptColumns = data.columns.filter((state, index) => {
    const column = columns.get(state.id);
    if (!column || column.status === "deprecated") {
      if (!stored)
        issues.push({
          path: `columns.${index}.id`,
          message: "Unknown, unavailable or retired column",
        });
      return false;
    }
    if (!columnAllowed(column, state, def))
      issues.push({
        path: `columns.${index}`,
        message: "Column options are outside the allowed registry settings",
      });
    return true;
  });
  for (const column of def.columns) {
    if (
      column.protected &&
      !keptColumns.some(({ id, visible }) => id === column.id && visible)
    ) {
      issues.push({
        path: "columns",
        message: `Required column ${column.id} must stay visible`,
      });
    }
  }
  if (stored) {
    const present = new Set(keptColumns.map(({ id }) => id));
    for (const column of def.columns) {
      if (column.appendToStoredLayouts && column.status === "active" && !present.has(column.id))
        keptColumns.push({ id: column.id, visible: false, width: column.defaultWidth });
    }
  }
  if (!keptColumns.some(({ visible }) => visible))
    issues.push({
      path: "columns",
      message: "A table needs at least one visible column",
    });

  const sorts = new Map(def.sorts.map((sort) => [sort.id, sort]));
  const keptSorts = data.sorting.filter((state, index) => {
    const sort = sorts.get(state.id);
    const supportsSort =
      sort?.directions.includes(state.direction) &&
      keptColumns.find(({ id }) => id === state.id)?.sortable !== false;
    if (!supportsSort && !stored)
      issues.push({
        path: `sorting.${index}`,
        message: "Unsupported sort key or direction",
      });
    return supportsSort;
  });
  if (!def.features.multipleSort && keptSorts.length > 1)
    issues.push({
      path: "sorting",
      message: "This data adapter supports one server sort",
    });

  const filters = new Map(def.filters.map((filter) => [filter.id, filter]));
  const keptFilters = data.filters.flatMap((state, index) => {
    const filter = filters.get(state.id);
    if (!filter) {
      if (!stored)
        issues.push({
          path: `filters.${index}.id`,
          message: "Unknown or unavailable filter",
        });
      return [];
    }
    if (!state.visible && filter.protected)
      issues.push({
        path: `filters.${index}.visible`,
        message: "This filter is part of the protected table navigation",
      });
    if (filterValueAllowed(filter, state)) return [state];
    if (!stored)
      issues.push({
        path: `filters.${index}.value`,
        message: "Value or operator is outside the registered filter contract",
      });
    return [{ id: state.id, visible: state.visible }];
  });
  for (const filter of def.filters) {
    if (
      filter.protected &&
      !keptFilters.some(({ id, visible }) => id === filter.id && visible)
    ) {
      issues.push({
        path: "filters",
        message: `Required filter ${filter.id} must stay visible`,
      });
    }
  }
  if (!def.features.densities.includes(data.options.density))
    issues.push({
      path: "options.density",
      message: "Unsupported table density",
    });

  const layout = {
    ...data,
    columns: keptColumns,
    sorting: keptSorts,
    filters: keptFilters,
  };
  for (const rule of checkFilterDependencies(def, layout)) {
    if (stored) {
      const filter = layout.filters.find(({ id }) => id === rule.id);
      if (filter) delete filter.value;
    } else
      issues.push({
        path: "filters",
        message: rule.requires
          ? `${rule.id} requires ${rule.requires}`
          : `${rule.id} cannot be combined with ${rule.excludes}`,
      });
  }
  return issues.length ? { ok: false, issues } : { ok: true, layout };
}

export function validateStudioTablePreferences(
  def: StudioTableDefinition,
  input: unknown,
  mode: StudioTableValidationMode = "publish",
): StudioTablePreferencesResult {
  const parsed = preferencesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: structIssues(parsed.error) };
  const { views, quick, activeId, defaultId } = parsed.data;
  const issues: StudioTableIssue[] = [];
  duplicateIds(views, "views", issues);
  const stored = mode === "stored";
  const validViews = views.flatMap((view, index) => {
    const result = validateStudioTableLayout(def, view.layout, mode);
    if (result.ok) return [{ ...view, layout: result.layout }];
    if (!stored)
      issues.push(
        ...result.issues.map((issue) => ({
          ...issue,
          path: `views.${index}.layout.${issue.path}`,
        })),
      );
    return [];
  });
  const validIds = new Set(validViews.map(({ id }) => id));
  const result = quick ? validateStudioTableLayout(def, quick, mode) : null;
  if (result && !result.ok && !stored)
    issues.push(
      ...result.issues.map((issue) => ({
        ...issue,
        path: `quick.${issue.path}`,
      })),
    );
  if (!stored && activeId && !validIds.has(activeId))
    issues.push({ path: "activeId", message: "Selected view is unavailable" });
  if (!stored && defaultId && !validIds.has(defaultId))
    issues.push({ path: "defaultId", message: "Default view is unavailable" });
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    preferences: {
      schemaVersion: 1,
      views: validViews,
      quick: result?.ok ? result.layout : null,
      activeId: activeId && validIds.has(activeId) ? activeId : null,
      defaultId: defaultId && validIds.has(defaultId) ? defaultId : null,
    },
  };
}

const legacyLayoutSchema = z.strictObject({
  columns: z
    .array(columnState.pick({ id: true, visible: true, width: true }))
    .min(1)
    .max(100),
  sort: sortState,
});

export function migrateLegacyStudioTableLayout(
  def: StudioTableDefinition,
  input: unknown,
): StudioTableLayout | null {
  const previous = legacyLayoutSchema.safeParse(input);
  if (
    !previous.success ||
    !previous.data.columns.some(({ visible }) => visible)
  )
    return null;
  const available = new Map(
    def.columns
      .filter(({ status }) => status === "active")
      .map((column) => [column.id, column]),
  );
  const taken = new Set<string>();
  const columns = previous.data.columns.flatMap((state) => {
    const column = available.get(state.id);
    if (!column || taken.has(state.id)) return [];
    taken.add(state.id);
    return [
      {
        ...state,
        visible: state.visible || !!column.protected,
        width: Math.min(
          column.maxWidth,
          Math.max(column.minWidth, state.width),
        ),
      },
    ];
  });
  columns.push(
    ...def.standardLayout.columns.filter(({ id }) => !taken.has(id)),
  );
  const sorting = def.sorts.some(({ id }) => id === previous.data.sort.id)
    ? [previous.data.sort]
    : def.standardLayout.sorting;
  const result = validateStudioTableLayout(def, {
    ...def.standardLayout,
    columns,
    sorting,
  });
  return result.ok ? result.layout : null;
}

/** Project metadata before sending it to the caller. A restricted protected
 * column makes the view unavailable instead of permitting an unusable layout. */
export function projectStudioTableDefinition(
  def: StudioTableDefinition,
  allows: (requirement: StudioTableAccess) => boolean,
): StudioTableDefinition | null {
  const columns = def.columns.filter((column) => allows(column));
  const filters = new Map(
    def.filters
      .filter((filter) => allows(filter))
      .map((filter) => [filter.id, filter]),
  );
  for (const _filter of def.filters) {
    // Remove dependent filters even when the dependency is indirect. The
    // definition is bounded and owned by the application.
    let changed = false;
    for (const { id, requires } of def.filterRules ?? []) {
      if (requires && !filters.has(requires))
        changed = filters.delete(id) || changed;
    }
    if (!changed) break;
  }
  const restrictedColumns = new Set(
    def.columns
      .filter((column) => !columns.includes(column))
      .map(({ id }) => id),
  );
  const restrictedFilters = new Set(
    def.filters.filter(({ id }) => !filters.has(id)).map(({ id }) => id),
  );
  if (
    def.columns.some(
      (column) => column.protected && restrictedColumns.has(column.id),
    ) ||
    def.filters.some(
      (filter) => filter.protected && restrictedFilters.has(filter.id),
    )
  )
    return null;
  const projected = {
    ...def,
    columns,
    filters: [...filters.values()],
    filterRules: def.filterRules?.filter(
      ({ id, requires, excludes }) =>
        filters.has(id) &&
        (!requires || filters.has(requires)) &&
        (!excludes || filters.has(excludes)),
    ),
    sorts: def.sorts.filter(
      (sort) => allows(sort) && !restrictedColumns.has(sort.id),
    ),
    actions: def.actions.filter((action) => allows(action)),
  };
  const standard = validateStudioTableLayout(
    projected,
    def.standardLayout,
    "stored",
  );
  return standard.ok ? { ...projected, standardLayout: standard.layout } : null;
}
