import { describe, expect, it } from "vitest";
import { salesInvoiceListQuery } from "../../schemas/src/sales-invoice-list.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceFieldIds,
  salesInvoiceListTable,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";
import { studioTableRegistry } from "./table-references.ts";
import { studioTableFilterValues, validateStudioTableLayout } from "./table.ts";

describe("Sales invoice Studio views", () => {
  it.each([
    {
      view: salesInvoiceQuickStudioView,
      standard: salesInvoiceQuickStandardLayout,
      type: "tabs",
    },
    {
      view: salesInvoiceDetailStudioView,
      standard: salesInvoiceDetailStandardLayout,
      type: "tree",
    },
  ])(
    "registers separate issued invoice layouts for $view.key",
    ({ view, standard, type }) => {
      expect(view.layoutTypes).toEqual([type]);
      expect(view.standardLayout).toEqual(standard("en"));
      const entries = [...walkStudioNodes(view.standardLayout.nodes)]
        .map(({ node }) => node)
        .filter((node) => node.kind === "navItem" || node.kind === "tab");
      expect(entries.map(({ id }) => id)).toEqual([
        "overview",
        "positions",
        "allocations",
      ]);
      if (type === "tree") {
        expect(entries).toMatchObject([
          { icon: "overview", isDefault: true },
          { icon: "details" },
          { icon: "documents" },
        ]);
      } else {
        expect(
          entries.find((node) => "isDefault" in node && node.isDefault)?.id,
        ).toBe("allocations");
      }
      for (const locale of ["de", "en"] as const) {
        expect(validateStudioLayout(view, standard(locale), "publish").ok).toBe(
          true,
        );
      }
      expect(
        view.fields.every(
          (field) =>
            field.readPermission === "sales.read" &&
            field.writePermission === null &&
            field.readOnlyIn.includes("view"),
        ),
      ).toBe(true);
      for (const id of [
        salesInvoiceFieldIds.documentStatus,
        salesInvoiceFieldIds.accountingStatus,
      ]) {
        expect(view.fields.find((field) => field.id === id)).toMatchObject({
          modes: ["view"],
          readOnlyIn: ["view"],
          readPermission: "sales.read",
          writePermission: null,
        });
        expect([...walkStudioNodes(view.standardLayout.nodes)]).toContainEqual(
          expect.objectContaining({
            node: expect.objectContaining({ fieldId: id }),
          }),
        );
      }
      expect(
        view.complexComponents.find(
          ({ id }) => id === salesInvoiceComponentIds.allocations,
        ),
      ).toMatchObject({
        permission: "sales.read",
        preview: "synthetic",
        state: "none",
        modes: ["view"],
      });
      for (const id of [
        salesInvoiceComponentIds.settlement,
        salesInvoiceComponentIds.corrections,
        salesInvoiceComponentIds.refunds,
      ]) {
        expect(
          view.complexComponents.find((component) => component.id === id),
        ).toMatchObject({
          permission: "finance.read",
          license: "module:finance",
          dataNeeds: [id],
          modes: ["view"],
          preview: "synthetic",
          state: "none",
        });
        expect([...walkStudioNodes(view.standardLayout.nodes)]).toContainEqual(
          expect.objectContaining({
            node: expect.objectContaining({ componentId: id }),
            ancestors: expect.arrayContaining([
              expect.objectContaining({ id: "overview" }),
            ]),
          }),
        );
      }
    },
  );

  it.each([
    {
      view: salesInvoiceQuickStudioView,
      standard: salesInvoiceQuickDraftStandardLayout,
    },
    {
      view: salesInvoiceDetailStudioView,
      standard: salesInvoiceDetailDraftStandardLayout,
    },
  ])(
    "registers one protected native draft editor for $view.key",
    ({ view, standard }) => {
      const draft = standard("en");
      expect(validateStudioLayout(view, draft, "publish").ok).toBe(true);
      for (const id of [
        salesInvoiceComponentIds.settlement,
        salesInvoiceComponentIds.corrections,
        salesInvoiceComponentIds.refunds,
      ]) {
        expect([...walkStudioNodes(draft.nodes)]).not.toContainEqual(
          expect.objectContaining({
            node: expect.objectContaining({ componentId: id }),
          }),
        );
      }
      expect(view.modes).toEqual(["view", "edit", "create"]);
      expect(
        view.complexComponents.find(
          ({ id }) => id === salesInvoiceComponentIds.draftPositions,
        ),
      ).toMatchObject({
        permission: "sales.write",
        modes: ["edit", "create"],
        state: "shared",
        preview: "synthetic",
        repeatable: false,
      });
      expect(
        view.complexComponents.find(
          ({ id }) => id === salesInvoiceComponentIds.draftSources,
        ),
      ).toMatchObject({
        permission: "sales.read",
        modes: ["edit", "create"],
        state: "none",
        preview: "synthetic",
      });
      const draftSources = [...walkStudioNodes(draft.nodes)].filter(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === salesInvoiceComponentIds.draftSources,
      );
      expect(draftSources).toHaveLength(1);
      expect(
        draftSources[0]?.ancestors.find(({ id }) => id === "positions"),
      ).toMatchObject({
        isDefault: true,
      });
      const nativeEditor = [...walkStudioNodes(draft.nodes)].filter(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === salesInvoiceComponentIds.draftPositions,
      );
      expect(nativeEditor).toHaveLength(1);
      expect(
        nativeEditor[0]?.ancestors.find(({ id }) => id === "positions"),
      ).toMatchObject({
        isDefault: true,
      });

      // A previous publication can omit optional nodes. The application opens its draft fallback.
      const existing = structuredClone(view.standardLayout);
      for (const { node } of walkStudioNodes(existing.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            ({ id }) =>
              id !== "panel-draft-positions" && id !== "panel-draft-sources",
          );
      }
      expect(validateStudioLayout(view, existing, "publish").ok).toBe(true);
    },
  );

  it.each([
    {
      view: salesInvoiceQuickStudioView,
      draft: salesInvoiceQuickDraftStandardLayout,
    },
    {
      view: salesInvoiceDetailStudioView,
      draft: salesInvoiceDetailDraftStandardLayout,
    },
  ])(
    "projects the native advance application in $view.key with compatible publications",
    ({ view, draft }) => {
      const id = salesInvoiceComponentIds.advanceApplication;
      expect(
        view.complexComponents.find((component) => component.id === id),
      ).toMatchObject({
        permission: "sales.read",
        modes: ["view", "edit", "create"],
        preview: "synthetic",
        state: "none",
        repeatable: false,
        dataNeeds: ["sales.invoice.advanceApplication"],
      });
      for (const [layout, section] of [
        [view.standardLayout, "overview"],
        [draft("en"), "positions"],
      ] as const) {
        const nodes = [...walkStudioNodes(layout.nodes)];
        const placements = nodes.filter(
          ({ node }) => node.kind === "registered" && node.componentId === id,
        );
        expect(placements).toHaveLength(1);
        expect(placements[0]?.ancestors).toContainEqual(
          expect.objectContaining({ id: section }),
        );
        const previous = structuredClone(layout);
        for (const { node } of walkStudioNodes(previous.nodes)) {
          if ("children" in node)
            node.children = node.children.filter(
              (child) => child.id !== "panel-advance-application",
            );
        }
        expect(validateStudioLayout(view, previous, "publish").ok).toBe(true);
      }
    },
  );

  it.each([
    "sales.invoice.issue",
    "sales.invoice.finance-handoff",
    "sales.invoice.advance-application.write",
  ])(
    "rejects the native business action %s in an invoice layout",
    (actionId) => {
      const layout = salesInvoiceDetailStandardLayout("en");
      const component = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) => node.kind === "registered",
      )?.node;
      if (component?.kind !== "registered")
        throw new Error("Missing registered invoice component");
      component.componentId = actionId;
      expect(
        validateStudioLayout(salesInvoiceDetailStudioView, layout, "publish")
          .ok,
      ).toBe(false);
    },
  );

  it("registers searchable proof references as a readable, wrappable invoice column", () => {
    const standard = salesInvoiceListTable.standardLayout;
    expect(
      salesInvoiceListTable.columns.find(
        ({ id }) => id === "serviceProofReferences",
      ),
    ).toMatchObject({
      renderer: "reference",
      protected: false,
      sortable: false,
      filterable: false,
      exportable: false,
      formats: ["default", "truncate", "wrap"],
    });
    expect(
      standard.columns.find(({ id }) => id === "serviceProofReferences"),
    ).toMatchObject({ visible: false, format: "wrap" });
    expect(
      validateStudioTableLayout(salesInvoiceListTable, {
        ...standard,
        columns: standard.columns.filter(
          ({ id }) => id !== "serviceProofReferences",
        ),
      }).ok,
    ).toBe(true);
  });

  it("prioritizes the invoice worklist and retains saved source columns", () => {
    const table = salesInvoiceListTable;
    const standard = table.standardLayout;
    const visible = standard.columns.filter(({ visible }) => visible);
    expect(visible.map(({ id }) => id)).toEqual([
      "reference",
      "customerName",
      "documentStatus",
      "issuedOn",
      "total",
      "sourceStatus",
    ]);
    expect(
      visible.reduce((total, { width }) => total + width, 0),
    ).toBeLessThanOrEqual(820);

    const previous = {
      ...standard,
      columns: [
        { id: "reference", visible: true, width: 170 },
        { id: "issuedOn", visible: true, width: 132, format: "short" },
        { id: "customerName", visible: true, width: 210 },
        { id: "total", visible: true, width: 145 },
        { id: "sourceStatus", visible: true, width: 160 },
        { id: "orderReferences", visible: true, width: 175 },
        { id: "deliveryReferences", visible: false, width: 175 },
        { id: "documentStatus", visible: true, width: 140 },
        {
          id: "serviceProofReferences",
          visible: true,
          width: 220,
          format: "wrap",
        },
      ],
    };
    expect(validateStudioTableLayout(table, previous, "stored")).toEqual({
      ok: true,
      layout: previous,
    });
  });

  it("shares the authorized server filters and keeps the invoice reference visible", () => {
    expect(studioTableRegistry.get("sales.invoices")).toBe(
      salesInvoiceListTable,
    );
    expect(salesInvoiceListTable).toMatchObject({
      viewKey: "sales.invoice.list",
      permission: "sales.read",
      writePermission: "sales.write",
      actions: [],
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    });
    const standard = salesInvoiceListTable.standardLayout;
    const validated = validateStudioTableLayout(salesInvoiceListTable, {
      ...standard,
      filters: [
        {
          id: "documentStatus",
          visible: true,
          value: { operator: "equals", value: "draft" },
        },
        {
          id: "q",
          visible: true,
          value: { operator: "contains", value: "INV-2026-001042" },
        },
        {
          id: "sourceStatus",
          visible: true,
          value: { operator: "equals", value: "legacy_unverified" },
        },
      ],
      sorting: [{ id: "issuedOn", direction: "desc" }],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(
      salesInvoiceListQuery.parse({
        ...studioTableFilterValues(validated.layout),
        sort: validated.layout.sorting[0]?.id,
        direction: validated.layout.sorting[0]?.direction,
        page: 2,
      }),
    ).toMatchObject({
      q: "INV-2026-001042",
      documentStatus: "draft",
      sourceStatus: "legacy_unverified",
      sort: "issuedOn",
      direction: "desc",
      page: 2,
    });
    expect(
      validateStudioTableLayout(salesInvoiceListTable, {
        ...standard,
        columns: standard.columns.filter(({ id }) => id !== "documentStatus"),
        filters: standard.filters.filter(({ id }) => id !== "documentStatus"),
      }).ok,
    ).toBe(true);
    expect(
      validateStudioTableLayout(salesInvoiceListTable, {
        ...standard,
        columns: standard.columns.map((column) =>
          column.id === "reference" ? { ...column, visible: false } : column,
        ),
      }).ok,
    ).toBe(false);
  });
});
