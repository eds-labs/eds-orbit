import { describe, expect, it } from "vitest";
import { salesBacklogQuery } from "../../schemas/src/sales-backlog.ts";
import { salesBacklogColumns, salesBacklogTable } from "./sales-backlog.ts";
import {
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";
import { studioTableFilterValues, validateStudioTableLayout } from "./table.ts";

describe("Sales backlog table", () => {
  it("registers the protected source and keeps allocation outside the table layout", () => {
    expect(studioTableRegistry.get("sales.backlog")).toBe(salesBacklogTable);
    expect(
      studioTableDefinitions.filter(
        ({ viewKey }) => viewKey === "sales.backlog.list",
      ),
    ).toEqual([salesBacklogTable]);
    expect(salesBacklogTable).toMatchObject({
      permission: "sales.read",
      writePermission: "sales.write",
      actions: [],
      pagination: { mode: "server", pageSize: 25, maxPageSize: 100 },
    });
    const standard = salesBacklogTable.standardLayout;
    expect(validateStudioTableLayout(salesBacklogTable, standard)).toEqual({
      ok: true,
      layout: standard,
    });
    expect(
      validateStudioTableLayout(salesBacklogTable, {
        ...standard,
        columns: standard.columns.map((column) =>
          column.id === "order" ? { ...column, visible: false } : column,
        ),
      }).ok,
    ).toBe(false);
  });

  it("shows the next action with demand and keeps a previous publication intact", () => {
    const standard = salesBacklogTable.standardLayout;
    const visible = standard.columns.filter(({ visible }) => visible);
    expect(visible.slice(0, 5).map(({ id }) => id)).toEqual([
      "order",
      "article",
      "need",
      "available",
      "action",
    ]);
    const previous = {
      ...standard,
      columns: salesBacklogColumns.map((id) => {
        const column = standard.columns.find((entry) => entry.id === id);
        if (!column) throw new Error(`Missing backlog column ${id}`);
        return column;
      }),
    };
    expect(validateStudioTableLayout(salesBacklogTable, previous)).toEqual({
      ok: true,
      layout: previous,
    });
  });

  it("translates published grouping and filtering to the server query", () => {
    const standard = salesBacklogTable.standardLayout;
    const candidate = {
      ...standard,
      filters: [
        {
          id: "groupBy",
          visible: true,
          value: { operator: "equals", value: "article" },
        },
        {
          id: "cause",
          visible: true,
          value: { operator: "equals", value: "stock_shortage" },
        },
        {
          id: "q",
          visible: true,
          value: { operator: "contains", value: "A-30042" },
        },
      ],
      sorting: [{ id: "need", direction: "desc" }],
    };
    const validated = validateStudioTableLayout(salesBacklogTable, candidate);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(
      salesBacklogQuery.parse({
        ...studioTableFilterValues(validated.layout),
        sort: validated.layout.sorting[0]?.id,
        direction: validated.layout.sorting[0]?.direction,
        page: 2,
      }),
    ).toMatchObject({
      groupBy: "article",
      cause: "stock_shortage",
      q: "A-30042",
      sort: "need",
      direction: "desc",
      page: 2,
    });
  });
});
