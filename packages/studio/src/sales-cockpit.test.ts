import { describe, expect, it } from "vitest";
import { salesCockpitQuery } from "../../schemas/src/sales-cockpit.ts";
import {
  salesCockpitStudioKey,
  salesCockpitTable,
  salesCockpitTableId,
} from "./sales-cockpit.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import {
  studioTableFilterValues,
  validateStudioTableLayout,
  type StudioTableLayout,
} from "./table.ts";

const standard = salesCockpitTable.standardLayout;

describe("Sales cockpit Studio table", () => {
  it("filters discount approvals through the existing native task kind", () => {
    expect(
      salesCockpitTable.filters.find(({ id }) => id === "kind"),
    ).toMatchObject({
      values: expect.arrayContaining(["discount_approval"]),
    });
    expect(salesCockpitQuery.parse({ kind: "discount_approval" }).kind).toBe(
      "discount_approval",
    );
    expect(salesCockpitTable.actions).toEqual([]);
  });
  it("uses one registry key and preserves the native task source and opener", () => {
    expect(studioTableRegistry.get(salesCockpitTableId)).toBe(
      salesCockpitTable,
    );
    expect(
      studioTableDefinitions.filter(
        ({ viewKey }) => viewKey === salesCockpitStudioKey,
      ),
    ).toEqual([salesCockpitTable]);
    expect(salesCockpitTable).toMatchObject({
      permission: "sales.read",
      writePermission: "sales.write",
      actions: [],
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
      features: { exports: [], multipleSort: false },
    });
    expect(
      salesCockpitTable.columns.every(({ exportable }) => !exportable),
    ).toBe(true);
    expect(validateStudioTableLayout(salesCockpitTable, standard)).toEqual({
      ok: true,
      layout: standard,
    });

    for (const id of ["reference", "action"]) {
      expect(
        validateStudioTableLayout(salesCockpitTable, {
          ...standard,
          columns: standard.columns.map((column) =>
            column.id === id ? { ...column, visible: false } : column,
          ),
        }),
      ).toMatchObject({
        ok: false,
        issues: expect.arrayContaining([
          expect.objectContaining({
            message: `Required column ${id} must stay visible`,
          }),
        ]),
      });
    }
  });

  it("feeds authorized published filters and sorting to the native server query", () => {
    const customized: StudioTableLayout = {
      ...standard,
      sorting: [{ id: "due", direction: "desc" }],
      filters: [
        {
          id: "q",
          visible: true,
          value: { operator: "contains", value: "AU-" },
        },
        {
          id: "kind",
          visible: true,
          value: { operator: "equals", value: "delivery_available" },
        },
        {
          id: "team",
          visible: true,
          value: { operator: "equals", value: "warehouse" },
        },
      ],
    };
    const published = validateStudioTableLayout(salesCockpitTable, customized);
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(
      salesCockpitQuery.parse({
        ...studioTableFilterValues(published.layout),
        sort: published.layout.sorting[0]!.id,
        direction: published.layout.sorting[0]!.direction,
        page: "2",
      }),
    ).toEqual({
      q: "AU-",
      kind: "delivery_available",
      team: "warehouse",
      sort: "due",
      direction: "desc",
      page: 2,
      pageSize: 25,
    });
  });

  it("rejects unpublished capabilities and strips stale stored options", () => {
    const candidate: StudioTableLayout = {
      ...standard,
      columns: [
        ...standard.columns,
        { id: "financeAmount", visible: true, width: 100 },
      ],
      sorting: [{ id: "financeAmount", direction: "desc" }],
      filters: [
        ...standard.filters,
        {
          id: "invoiceId",
          visible: true,
          value: { operator: "equals", value: "example" },
        },
      ],
    };
    expect(validateStudioTableLayout(salesCockpitTable, candidate).ok).toBe(
      false,
    );
    expect(
      validateStudioTableLayout(salesCockpitTable, candidate, "stored"),
    ).toMatchObject({
      ok: true,
      layout: { ...standard, sorting: [] },
    });
    expect(
      validateStudioTableLayout(salesCockpitTable, {
        ...standard,
        filters: standard.filters.map((filter) =>
          filter.id === "team"
            ? { ...filter, value: { operator: "equals", value: "everything" } }
            : filter,
        ),
      }).ok,
    ).toBe(false);
  });
});
