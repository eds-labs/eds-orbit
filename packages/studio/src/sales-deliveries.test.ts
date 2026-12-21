import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { salesDeliveryListQuery } from "../../schemas/src/sales-delivery-list.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  salesDeliveryComponentIds,
  salesDeliveryDetailStandardLayout,
  salesDeliveryDetailStudioView,
  salesDeliveryFieldIds,
  salesDeliveryListTable,
  salesDeliveryQuickStandardLayout,
  salesDeliveryQuickStudioView,
} from "./sales-deliveries.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import {
  studioTableFilterValues,
  validateStudioTableLayout,
  type StudioTableLayout,
} from "./table.ts";

const variants = [
  {
    view: salesDeliveryQuickStudioView,
    localized: salesDeliveryQuickStandardLayout,
    layoutType: "tabs",
    entryKind: "tab",
    defaultId: "positions",
    defaultLabel: { de: "Positionen", en: "Line items" },
  },
  {
    view: salesDeliveryDetailStudioView,
    localized: salesDeliveryDetailStandardLayout,
    layoutType: "tree",
    entryKind: "navItem",
    defaultId: "overview",
    defaultLabel: { de: "Übersicht", en: "Overview" },
  },
] as const;

describe("AP08.12 delivery Studio registrations", () => {
  it.each(variants)(
    "delivers a localized, read-only standard for $view.key",
    ({ view, localized, layoutType, entryKind, defaultId, defaultLabel }) => {
      expect(view.standardLayout).toEqual(localized("en"));
      expect(view.layoutTypes).toEqual([layoutType]);
      expect(view.modes).toEqual(["view"]);
      for (const locale of ["de", "en"] as const) {
        const layout = localized(locale);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        const entries = [...walkStudioNodes(layout.nodes)]
          .map(({ node }) => node)
          .filter((node) => node.kind === entryKind);
        expect(entries.map(({ id }) => id)).toEqual(["overview", "positions"]);
        if (entryKind === "navItem") {
          expect(entries).toMatchObject([
            { icon: "overview" },
            { icon: "details" },
          ]);
        }
        const defaultEntry = entries.find(
          (node) => "isDefault" in node && node.isDefault,
        );
        expect(defaultEntry).toMatchObject({
          id: defaultId,
          title: defaultLabel[locale],
        });
      }
      expect(view.fields.map(({ id }) => id)).toEqual(
        Object.values(salesDeliveryFieldIds),
      );
      expect(
        view.fields.every(
          (field) =>
            field.readPermission === "sales.read" &&
            field.writePermission === null &&
            field.readOnlyIn.includes("view"),
        ),
      ).toBe(true);
      expect(view.complexComponents.map(({ id }) => id)).toEqual(
        Object.values(salesDeliveryComponentIds),
      );
      expect(
        view.complexComponents.every(
          (component) =>
            component.permission === "sales.read" &&
            component.preview === "synthetic" &&
            component.state === "none" &&
            component.modes.length === 1 &&
            component.modes.includes("view"),
        ),
      ).toBe(true);
    },
  );

  it.each(variants)(
    "reuses the published position placement for consolidated sources in $view.key",
    ({ view }) => {
      const component = view.complexComponents.find(
        ({ id }) => id === "sales.delivery.sources",
      );
      expect(component).toMatchObject({
        version: 2,
        modes: ["view"],
        permission: "sales.read",
        preview: "synthetic",
      });
      const legacyPlacement = structuredClone(view.standardLayout);
      const positions = [...walkStudioNodes(legacyPlacement.nodes)].find(
        ({ node }) => node.id === "panel-positions",
      )?.node;
      expect(positions).toMatchObject({
        kind: "registered",
        componentId: "sales.delivery.sources",
      });
      expect(validateStudioLayout(view, legacyPlacement, "publish").ok).toBe(
        true,
      );
    },
  );

  it("rejects cross-layout and foreign field or action placement", () => {
    expect(
      validateStudioLayout(
        salesDeliveryDetailStudioView,
        salesDeliveryQuickStandardLayout("en"),
        "publish",
      ).ok,
    ).toBe(false);
    expect(
      validateStudioLayout(
        salesDeliveryQuickStudioView,
        salesDeliveryDetailStandardLayout("en"),
        "publish",
      ).ok,
    ).toBe(false);
    const layout = salesDeliveryQuickStandardLayout("en");
    const component = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.kind === "registered",
    )?.node;
    if (component?.kind !== "registered")
      throw new Error("Missing registered delivery component");
    component.componentId = "sales.order.deliver";
    expect(
      validateStudioLayout(salesDeliveryQuickStudioView, layout, "publish").ok,
    ).toBe(false);

    const edited = salesDeliveryDetailStandardLayout("en");
    const field = [...walkStudioNodes(edited.nodes)].find(
      ({ node }) => node.kind === "field",
    )?.node;
    if (field?.kind !== "field")
      throw new Error("Missing registered delivery field");
    field.fieldId = "sales.delivery.purchasingCost";
    expect(
      validateStudioLayout(salesDeliveryDetailStudioView, edited, "publish").ok,
    ).toBe(false);
  });

  it("protects the list opener and maps eligible filters and sorts to the paginated Sales API", () => {
    const definition = salesDeliveryListTable;
    const standard = definition.standardLayout;
    expect(studioTableRegistry.get("sales.delivery-notes")).toBe(definition);
    expect(
      studioTableDefinitions.filter(
        ({ viewKey }) => viewKey === "sales.delivery.list",
      ),
    ).toEqual([definition]);
    expect(definition).toMatchObject({
      permission: "sales.read",
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
      rowSelection: "none",
      features: { multipleSort: false, exports: [] },
      actions: [],
    });
    expect(validateStudioTableLayout(definition, standard)).toEqual({
      ok: true,
      layout: standard,
    });
    expect(standard.columns.map(({ id }) => id)).toEqual([
      "reference",
      "customerName",
      "orderReference",
      "kind",
      "deliveredOn",
      "orderRevision",
    ]);
    const previousColumns = standard.columns.filter(
      ({ id }) => id !== "customerName",
    );
    expect(
      validateStudioTableLayout(
        definition,
        { ...standard, columns: previousColumns },
        "stored",
      ),
    ).toEqual({
      ok: true,
      layout: {
        ...standard,
        columns: [
          ...previousColumns,
          { id: "customerName", visible: false, width: 180 },
        ],
      },
    });
    const filtered: StudioTableLayout = {
      ...standard,
      filters: [
        {
          id: "q",
          visible: true,
          value: { operator: "contains", value: "AU-2026" },
        },
        {
          id: "kind",
          visible: true,
          value: { operator: "equals", value: "service" },
        },
      ],
      sorting: [{ id: "orderReference", direction: "asc" }],
    };
    expect(validateStudioTableLayout(definition, filtered, "publish").ok).toBe(
      true,
    );
    expect(
      salesDeliveryListQuery.parse({
        ...studioTableFilterValues(filtered),
        sort: filtered.sorting[0]?.id,
        direction: filtered.sorting[0]?.direction,
        page: 2,
      }),
    ).toMatchObject({
      q: "AU-2026",
      kind: "service",
      sort: "orderReference",
      direction: "asc",
      page: 2,
    });
    expect(
      validateStudioTableLayout(
        definition,
        {
          ...standard,
          columns: standard.columns.map((column) =>
            column.id === "reference" ? { ...column, visible: false } : column,
          ),
        },
        "publish",
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        definition,
        {
          ...standard,
          sorting: [{ id: "orderRevision", direction: "asc" }],
        },
        "publish",
      ).ok,
    ).toBe(false);
  });

  it("keeps checkable coverage for each registered view and excludes the assistant from Studio placements", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.12-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.views[0]).toMatchObject({
      viewKey: salesDeliveryListTable.viewKey,
      tableId: salesDeliveryListTable.id,
      schemaVersion: salesDeliveryListTable.schemaVersion,
      columns: salesDeliveryListTable.columns
        .filter(({ introducedIn }) => introducedIn === 1)
        .map(({ id }) => id),
      filters: salesDeliveryListTable.filters.map(({ id }) => id),
      sorts: salesDeliveryListTable.sorts.map(({ id }) => id),
    });
    expect(coverage.views.slice(1)).toMatchObject(
      variants.map(({ view, layoutType }) => ({
        viewKey: view.key,
        layoutType,
        modes: view.modes,
        // AP08-UX.03 covers the optional net value added after AP08.12.
        fields: view.fields
          .filter(({ introducedIn }) => introducedIn === 1)
          .map(({ id }) => id),
        // AP08.36 has its own coverage for the optional dispatch placement.
        components: view.complexComponents
          .filter(({ id }) => id !== salesDeliveryComponentIds.dispatchStatus)
          .map(({ id }) => id),
      })),
    );
    expect(coverage.bindings).toContainEqual(
      expect.objectContaining({
        id: "deliverOrder",
        status: "protected",
      }),
    );
  });
});
