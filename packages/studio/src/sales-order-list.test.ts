import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  salesOrderListQuery,
  salesOrderWorkGroups,
} from "../../schemas/src/sales-order-list.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import {
  projectStudioTableDefinition,
  studioTableFilterValues,
  validateStudioTableLayout,
  type StudioTableLayout,
} from "./table.ts";

const definition = salesOrderListTable;
const standard = definition.standardLayout;

describe("AP08.01 Orders Studio registry", () => {
  it("uses a stable registered view, compact delivered layout and allowlisted server query contract", () => {
    expect(studioTableRegistry.get("sales.orders")).toBe(definition);
    expect(
      studioTableDefinitions.filter(
        ({ viewKey }) => viewKey === "sales.order.list",
      ),
    ).toEqual([definition]);
    expect(definition).toMatchObject({
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
      rowSelection: "multiple",
      features: { exports: [], multipleSort: false },
      actions: [],
      standardLayout: {
        options: { density: "compact" },
        sorting: [{ id: "createdAt", direction: "desc" }],
      },
    });
    expect(validateStudioTableLayout(definition, standard)).toEqual({
      ok: true,
      layout: standard,
    });

    const noOrderLink = {
      ...standard,
      columns: standard.columns.map((column) =>
        column.id === "orderNumber" ? { ...column, visible: false } : column,
      ),
    };
    expect(validateStudioTableLayout(definition, noOrderLink).ok).toBe(false);
    expect(
      validateStudioTableLayout(definition, {
        ...standard,
        sorting: [{ id: "paymentStatus", direction: "asc" }],
      }).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(definition, {
        ...standard,
        filters: [...standard.filters, { id: "paymentStatus", visible: true }],
      }).ok,
    ).toBe(false);
  });

  it("drops the restricted Finance column from stored variants without losing authorized changes", () => {
    const projected = projectStudioTableDefinition(
      definition,
      ({ permission, license }) =>
        permission !== "finance.read" && license !== "module:finance",
    )!;
    const custom: StudioTableLayout = {
      ...standard,
      columns: standard.columns.map((column) =>
        column.id === "customerName" ? { ...column, width: 350 } : column,
      ),
    };
    expect(projected.columns.map(({ id }) => id)).not.toContain(
      "paymentStatus",
    );
    expect(projected.standardLayout.columns.map(({ id }) => id)).not.toContain(
      "paymentStatus",
    );
    expect(validateStudioTableLayout(projected, custom, "publish").ok).toBe(
      false,
    );
    const runtime = validateStudioTableLayout(projected, custom, "stored");
    expect(runtime.ok).toBe(true);
    if (!runtime.ok)
      throw new Error("Custom Orders layout must project to a valid layout");
    expect(runtime.layout.columns).toContainEqual({
      id: "customerName",
      visible: true,
      width: 350,
    });
    expect(runtime.layout.columns.map(({ id }) => id)).not.toContain(
      "paymentStatus",
    );
  });

  it("keeps all eligible table identifiers and their access in the coverage catalog", () => {
    const raw = readFileSync(
      new URL(
        "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.01-coverage.json",
        import.meta.url,
      ),
      "utf8",
    );
    const coverage = JSON.parse(raw);
    expect(coverage.viewKey).toBe(definition.viewKey);
    expect(coverage.tableId).toBe(definition.id);
    expect(coverage.layoutVersion).toBe(definition.schemaVersion);
    expect(coverage.columns.map(({ id }: { id: string }) => id)).toEqual(
      definition.columns.map(({ id }) => id),
    );
    for (const kind of ["filters", "sorts"] as const) {
      expect(
        coverage[kind].map(
          ({ id, queryKey }: { id: string; queryKey: string }) => ({
            id,
            queryKey,
          }),
        ),
      ).toEqual(
        definition[kind]
          .filter(({ id }) => kind !== "filters" || id !== "workGroup")
          .map(({ id, queryKey }) => ({ id, queryKey })),
      );
    }
    const payment = definition.columns.find(({ id }) => id === "paymentStatus");
    expect(
      coverage.columns.find(({ id }: { id: string }) => id === "paymentStatus"),
    ).toMatchObject({
      permission: payment?.permission,
      license: payment?.license,
    });
  });
});

describe("AP08.03 Orders work groups", () => {
  it("binds saved work groups to the native query before pagination", () => {
    expect(
      definition.filters.find(({ id }) => id === "workGroup"),
    ).toMatchObject({
      queryKey: "workGroup",
      dataType: "enum",
      operators: ["equals"],
      values: salesOrderWorkGroups,
    });
    for (const workGroup of salesOrderWorkGroups) {
      const configured = {
        ...standard,
        filters: standard.filters.map((filter) =>
          filter.id === "workGroup"
            ? { ...filter, value: { operator: "equals", value: workGroup } }
            : filter,
        ),
      };
      const result = validateStudioTableLayout(definition, configured);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("Registered group must be valid");
      expect(
        salesOrderListQuery.parse({
          ...studioTableFilterValues(result.layout),
          page: 2,
        }),
      ).toMatchObject({ workGroup, page: 2 });
    }

    expect(
      validateStudioTableLayout(definition, {
        ...standard,
        filters: [
          {
            id: "workGroup",
            visible: true,
            value: { operator: "equals", value: "paid" },
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("retains layouts published before the optional work group filter existed", () => {
    const earlier = {
      ...standard,
      filters: standard.filters.filter(({ id }) => id !== "workGroup"),
    };
    expect(validateStudioTableLayout(definition, earlier, "stored")).toEqual({
      ok: true,
      layout: earlier,
    });
  });
});
