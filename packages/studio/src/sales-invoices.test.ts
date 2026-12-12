import { describe, expect, it } from "vitest";
import { salesInvoiceListQuery } from "../../schemas/src/sales-invoice-list.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceListTable,
  salesInvoiceQuickStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";
import { studioTableRegistry } from "./table-references.ts";
import { studioTableFilterValues, validateStudioTableLayout } from "./table.ts";

describe("AP08.17 invoice Studio views", () => {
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
    "registers separate read-only layouts for $view.key",
    ({ view, standard, type }) => {
      expect(view.layoutTypes).toEqual([type]);
      expect(view.standardLayout).toEqual(standard("en"));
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
    },
  );

  it("rejects a business action in an invoice layout", () => {
    const layout = salesInvoiceDetailStandardLayout("en");
    const component = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.kind === "registered",
    )?.node;
    if (component?.kind !== "registered")
      throw new Error("Missing registered invoice component");
    component.componentId = "sales.invoice.issue";
    expect(
      validateStudioLayout(salesInvoiceDetailStudioView, layout, "publish").ok,
    ).toBe(false);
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
      sourceStatus: "legacy_unverified",
      sort: "issuedOn",
      direction: "desc",
      page: 2,
    });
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
