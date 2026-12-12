import { describe, expect, it } from "vitest";
import {
  logisticsReturnListQuery,
  logisticsReturnListSortKeys,
  logisticsReturnState,
} from "../../schemas/src/logistics-return.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  logisticsReturnColumns,
  logisticsReturnComponentIds,
  logisticsReturnDetailStandardLayout,
  logisticsReturnDetailStudioView,
  logisticsReturnFieldIds,
  logisticsReturnListTable,
  logisticsReturnQuickStandardLayout,
  logisticsReturnQuickStudioView,
} from "./logistics-returns.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import { studioTableFilterValues, validateStudioTableLayout } from "./table.ts";

describe("Logistics return controls in Studio", () => {
  it("uses the service's paginated, read-only authorized filter and sort contract", () => {
    const definition = logisticsReturnListTable;
    expect(studioTableRegistry.get("logistics.returns")).toBe(definition);
    expect(
      studioTableDefinitions.filter(
        ({ viewKey }) => viewKey === "logistics.return.list",
      ),
    ).toEqual([definition]);
    expect(definition).toMatchObject({
      module: "logistics",
      permission: "logistics.read",
      writePermission: "logistics.write",
      actions: [],
      features: { exports: [], multipleSort: false },
      rowSelection: "none",
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    });
    expect(definition.columns.map(({ id }) => id)).toEqual([
      ...logisticsReturnColumns,
    ]);
    expect(definition.sorts.map(({ queryKey }) => queryKey)).toEqual([
      ...logisticsReturnListSortKeys,
    ]);
    expect(definition.filters[1]).toMatchObject({
      queryKey: "state",
      values: logisticsReturnState.options,
    });
    const standard = definition.standardLayout;
    expect(validateStudioTableLayout(definition, standard, "publish").ok).toBe(
      true,
    );
    const configured = {
      ...standard,
      filters: [
        {
          id: "q",
          visible: true,
          value: { operator: "contains" as const, value: "SND-2026" },
        },
        {
          id: "state",
          visible: true,
          value: { operator: "equals" as const, value: "partially_received" },
        },
      ],
      sorting: [{ id: "reference", direction: "asc" as const }],
    };
    expect(
      validateStudioTableLayout(definition, configured, "publish").ok,
    ).toBe(true);
    expect(
      logisticsReturnListQuery.parse({
        ...studioTableFilterValues(configured),
        sortBy: configured.sorting[0]!.id,
        sortDirection: configured.sorting[0]!.direction,
        page: 2,
      }),
    ).toEqual({
      q: "SND-2026",
      state: "partially_received",
      sortBy: "reference",
      sortDirection: "asc",
      page: 2,
      pageSize: 25,
    });
  });

  it("protects the return opener and disallows unknown columns and sorts", () => {
    const { standardLayout, ...rest } = logisticsReturnListTable;
    const table = { ...rest, standardLayout };
    expect(
      validateStudioTableLayout(
        table,
        {
          ...standardLayout,
          columns: standardLayout.columns.map((column) =>
            column.id === "reference" ? { ...column, visible: false } : column,
          ),
        },
        "publish",
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        table,
        {
          ...standardLayout,
          sorting: [{ id: "shipmentReference", direction: "asc" }],
        },
        "publish",
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        table,
        {
          ...standardLayout,
          columns: [
            ...standardLayout.columns,
            { id: "customerMessage", visible: true, width: 120 },
          ],
        },
        "publish",
      ).ok,
    ).toBe(false);
  });

  it("keeps stable Logistics read bindings in independent quick and detail layouts", () => {
    const views = [
      {
        view: logisticsReturnQuickStudioView,
        standard: logisticsReturnQuickStandardLayout,
        type: "tabs",
      },
      {
        view: logisticsReturnDetailStudioView,
        standard: logisticsReturnDetailStandardLayout,
        type: "tree",
      },
    ] as const;
    expect(views.map(({ view: { key } }) => key)).toEqual([
      "logistics.return.quick",
      "logistics.return.detail",
    ]);
    for (const { view, standard, type } of views) {
      expect(view).toMatchObject({
        module: "logistics",
        layoutTypes: [type],
        modes: ["view"],
        complexComponents: [
          {
            id: logisticsReturnComponentIds.positions,
            permission: "logistics.read",
            state: "none",
            preview: "synthetic",
            dataNeeds: ["logistics.return.record"],
          },
          {
            id: logisticsReturnComponentIds.inspection,
            permission: "logistics.read",
            state: "none",
            preview: "synthetic",
            dataNeeds: ["logistics.return.inspection"],
          },
          {
            id: logisticsReturnComponentIds.replacement,
            permission: "logistics.read",
            modes: ["view"],
            state: "none",
            preview: "synthetic",
            dataNeeds: ["logistics.return.replacement"],
          },
        ],
      });
      expect(view.fields.map(({ id }) => id).sort()).toEqual(
        Object.values(logisticsReturnFieldIds).sort(),
      );
      expect(
        view.fields.every(
          ({ readPermission, writePermission }) =>
            readPermission === "logistics.read" && writePermission === null,
        ),
      ).toBe(true);
      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        const placements = [...walkStudioNodes(layout.nodes)].map(
          ({ node }) => node,
        );
        expect(placements.filter(({ kind }) => kind === "registered")).toEqual([
          expect.objectContaining({
            componentId: logisticsReturnComponentIds.positions,
          }),
          expect.objectContaining({
            componentId: logisticsReturnComponentIds.inspection,
          }),
          expect.objectContaining({
            componentId: logisticsReturnComponentIds.replacement,
          }),
        ]);
        const legacyPublication = structuredClone(layout);
        for (const { node } of walkStudioNodes(legacyPublication.nodes)) {
          if ("children" in node && node.children)
            node.children = node.children.filter(
              ({ id }) =>
                id !== "panel-replacement" && id !== "panel-inspection",
            );
        }
        expect(
          validateStudioLayout(view, legacyPublication, "publish").ok,
        ).toBe(true);
        const component = placements.find(({ kind }) => kind === "registered");
        expect(component).toMatchObject({
          kind: "registered",
          componentId: logisticsReturnComponentIds.positions,
        });
        if (component?.kind !== "registered")
          throw new Error("Missing Logistics positions");
        component.componentId = "logistics.return.receive";
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(false);
      }
    }
  });
});
