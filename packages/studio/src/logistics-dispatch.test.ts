import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { salesDispatchQuery } from "../../schemas/src/sales-dispatch-workspace.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  dispatchListTable,
  dispatchQuickStandardLayout,
  dispatchQuickStudioView,
} from "./logistics-dispatch.ts";
import { studioTableRegistry } from "./table-references.ts";
import { studioTableFilterValues, validateStudioTableLayout } from "./table.ts";

describe("Dispatch workspace controls in Studio", () => {
  it("uses the registered permissions, protected opener and native search filters", () => {
    const table = dispatchListTable;
    expect(studioTableRegistry.get("logistics.dispatch")).toBe(table);
    expect(table.permission).toBe("logistics.read");
    expect(table.rowSelection).toBe("multiple");
    expect(table.actions).toEqual([]);
    expect(
      table.columns.every((column) =>
        column.requiresPermissions?.includes("sales.read"),
      ),
    ).toBe(true);
    const standard = table.standardLayout;
    const configured = {
      ...standard,
      filters: standard.filters.map((filter) => ({
        ...filter,
        value:
          filter.id === "q"
            ? { operator: "contains" as const, value: "Synthetic dispatch" }
            : filter.id === "from"
              ? { operator: "equals" as const, value: "2027-01-13" }
              : filter.id === "status"
                ? { operator: "equals" as const, value: "partial" }
                : undefined,
      })),
    };
    expect(validateStudioTableLayout(table, configured, "publish").ok).toBe(
      true,
    );
    expect(
      salesDispatchQuery.parse(studioTableFilterValues(configured)),
    ).toMatchObject({
      q: "Synthetic dispatch",
      from: "2027-01-13",
      status: "partial",
    });
    expect(
      validateStudioTableLayout(
        table,
        {
          ...standard,
          columns: standard.columns.map(({ id, ...column }) => ({
            id,
            ...column,
            visible: id === "orderReference" ? false : column.visible,
          })),
        },
        "publish",
      ).ok,
    ).toBe(false);
  });

  it("keeps all quick fields and read components in the documented localized layouts", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08-wf03-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const [list, quick] = coverage.views;
    expect(list.columns).toEqual(dispatchListTable.columns.map(({ id }) => id));
    expect(list.filters).toEqual(dispatchListTable.filters.map(({ id }) => id));
    expect(quick.viewKey).toBe(dispatchQuickStudioView.key);
    for (const locale of ["de", "en"] as const) {
      const layout = dispatchQuickStandardLayout(locale);
      expect(validateStudioLayout(dispatchQuickStudioView, layout).ok).toBe(
        true,
      );
      const nodes = [...walkStudioNodes(layout.nodes)].map(({ node }) => node);
      expect(
        nodes.flatMap((node) => (node.kind === "field" ? [node.fieldId] : [])),
      ).toEqual(quick.fields);
      expect(
        nodes.flatMap((node) =>
          node.kind === "registered" ? [node.componentId] : [],
        ),
      ).toEqual(quick.components);
    }
  });
});
