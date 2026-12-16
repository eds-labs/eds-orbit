import { describe, expect, it } from "vitest";
import {
  salesOrderConfirmationListQuery,
  salesOrderConfirmationSorts,
} from "../../schemas/src/sales-order-confirmation.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  salesOrderConfirmationColumns,
  salesOrderConfirmationComponents,
  salesOrderConfirmationStandardLayout,
  salesOrderConfirmationStudioView,
  salesOrderConfirmationTable,
} from "./sales-order-confirmation.ts";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
  salesOrderStudioFieldIds,
} from "./sales-order-record.ts";
import { validateStudioTableLayout } from "./table.ts";
import { studioTableRegistry } from "./table-references.ts";

describe("AP08.09 confirmation Studio registry", () => {
  it("uses a separate read-only confirmation view and synthetic archive components", () => {
    const view = salesOrderConfirmationStudioView;
    expect(view.key).toBe("sales.order.confirmation.detail");
    expect(view.modes).toEqual(["view"]);
    expect(
      view.fields.every(
        (field) =>
          field.readPermission === "sales.read" &&
          field.writePermission === null &&
          field.readOnlyIn.includes("view"),
      ),
    ).toBe(true);
    expect(
      view.complexComponents.every(
        (component) =>
          component.permission === "sales.read" &&
          component.preview === "synthetic",
      ),
    ).toBe(true);
    expect(view.complexComponents.map(({ id }) => id)).toEqual(
      Object.values(salesOrderConfirmationComponents),
    );
    for (const locale of ["de", "en"] as const) {
      const layout = salesOrderConfirmationStandardLayout(locale);
      expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      expect(
        new Set(
          [...walkStudioNodes(layout.nodes)].map(({ node }) => node.kind),
        ),
      ).toEqual(new Set(["field", "registered"]));
    }
  });

  it("protects the history opener and uses only the allowed server filter and sorts", () => {
    const definition = salesOrderConfirmationTable;
    const standard = definition.standardLayout;
    expect(studioTableRegistry.get("sales.order.confirmations")).toBe(
      definition,
    );
    expect(definition.columns.map(({ id }) => id)).toEqual([
      ...salesOrderConfirmationColumns,
    ]);
    expect(definition.sorts.map(({ queryKey }) => queryKey)).toEqual([
      ...salesOrderConfirmationSorts,
    ]);
    expect(salesOrderConfirmationListQuery.parse({})).toMatchObject({
      pageSize: definition.pagination.pageSize,
      sort: "orderRevision",
      direction: "desc",
    });
    expect(validateStudioTableLayout(definition, standard).ok).toBe(true);
    expect(
      validateStudioTableLayout(definition, {
        ...standard,
        columns: standard.columns.map((column) =>
          column.id === "number" ? { ...column, visible: false } : column,
        ),
      }).ok,
    ).toBe(false);
    expect(
      salesOrderConfirmationListQuery.safeParse({ sort: "pdf" }).success,
    ).toBe(false);
    expect(
      salesOrderConfirmationListQuery.safeParse({ q: "x".repeat(101) }).success,
    ).toBe(false);
  });

  it("adds release fields to the existing order presentations without changing action permissions", () => {
    const releaseFields = [
      salesOrderStudioFieldIds.releaseStatus,
      salesOrderStudioFieldIds.releaseRevision,
      salesOrderStudioFieldIds.releasedAt,
    ];
    for (const view of [
      salesOrderDetailStudioView,
      salesOrderQuickStudioView,
    ]) {
      for (const id of releaseFields) {
        expect(view.fields.find((field) => field.id === id)).toMatchObject({
          modes: ["view"],
          readPermission: "sales.read",
          writePermission: null,
        });
      }
      expect(
        validateStudioLayout(view, view.standardLayout, "publish").ok,
      ).toBe(true);
    }
  });
});
