import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  salesOrderListQuery,
  salesOrderListItem,
  salesOrderSorts,
  salesOrderWorkGroups,
} from "../../schemas/src/sales-order-list.ts";
import {
  salesOrderReferenceKeys,
  salesOrderReferenceProfile,
} from "./profile-references.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import {
  projectStudioTableDefinition,
  studioTableFilterValues,
  validateStudioTableLayout,
  validateStudioTablePreferences,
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
});

describe("AP08-UX.02 operational Orders table", () => {
  it("keeps earlier publications, quick preferences and named views intact", () => {
    const earlier: StudioTableLayout = {
      ...standard,
      columns: [
        { id: "customerName", visible: true, width: 350, format: "wrap" },
        { id: "orderNumber", visible: true, width: 140, pin: "left" },
        { id: "createdAt", visible: true, width: 132, format: "short" },
        { id: "orderStatus", visible: true, width: 110 },
        { id: "releaseStatus", visible: true, width: 160 },
        { id: "deliveryStatus", visible: false, width: 155 },
        { id: "invoiceStatus", visible: true, width: 128 },
        { id: "paymentStatus", visible: false, width: 128 },
      ],
      sorting: [{ id: "customerName", direction: "asc" }],
      filters: [
        {
          id: "workGroup",
          visible: true,
          value: { operator: "equals", value: "partially_delivered" },
        },
      ],
    };
    const preferences = {
      schemaVersion: 1,
      activeId: "partial",
      defaultId: "partial",
      views: [{ id: "partial", name: "Partial deliveries", layout: earlier }],
      quick: earlier,
    };
    for (const mode of ["stored", "publish"] as const) {
      expect(validateStudioTableLayout(definition, earlier, mode)).toEqual({
        ok: true,
        layout: earlier,
      });
      expect(
        validateStudioTablePreferences(definition, preferences, mode),
      ).toEqual({ ok: true, preferences });
    }
  });

  it("keeps new columns optional and only sorts by authorized server keys", () => {
    for (const { id, sortable, exportable } of definition.columns) {
      expect(salesOrderListItem.shape).toHaveProperty(id);
      expect(sortable).toBe(salesOrderSorts.some((key) => key === id));
      expect(exportable).toBe(false);
      const sorting = [{ id, direction: "asc" }];
      expect(
        validateStudioTableLayout(definition, { ...standard, sorting }).ok,
      ).toBe(sortable);
      expect(salesOrderListQuery.safeParse({ sort: id }).success).toBe(
        sortable,
      );
    }
    const custom = {
      ...standard,
      columns: standard.columns.map((column) =>
        column.id === "shippingStatus" ? { ...column, visible: true } : column,
      ),
      sorting: [{ id: "deliveryDate", direction: "asc" }],
    };
    expect(validateStudioTableLayout(definition, custom)).toEqual({
      ok: true,
      layout: custom,
    });
  });

  it("keeps all eligible table identifiers and their access in the coverage catalog", () => {
    const raw = readFileSync(
      new URL(
        "../../../docs/erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.02-coverage.json",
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
    expect(coverage.permission).toBe(definition.permission);
    expect(coverage.hiddenByDefault).toEqual(
      standard.columns.filter(({ visible }) => !visible).map(({ id }) => id),
    );
    expect(
      coverage.filters.find(({ id }: { id: string }) => id === "workGroup")
        .values,
    ).toEqual(salesOrderWorkGroups);
    for (const key of salesOrderReferenceKeys) {
      const entry = salesOrderReferenceProfile(
        key,
        "en",
        definition,
      ).views.find(({ kind }) => kind === "table");
      if (entry?.kind !== "table" || entry.source !== "configuration")
        throw new Error("Missing Orders table starter");
      const result = validateStudioTableLayout(definition, entry.configuration);
      if (!result.ok) throw new Error("Invalid Orders starter");
      expect(coverage.profiles[key]).toEqual(
        result.layout.columns
          .filter(({ visible }) => visible)
          .map(({ id }) => id),
      );
    }
    for (const kind of ["filters", "sorts"] as const) {
      expect(
        coverage[kind].map(
          ({ id, queryKey }: { id: string; queryKey: string }) => ({
            id,
            queryKey,
          }),
        ),
      ).toEqual(definition[kind].map(({ id, queryKey }) => ({ id, queryKey })));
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
