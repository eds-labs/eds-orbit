import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfigurableTable, type TableView } from "./record-workspace";

const view: TableView<"name"> = {
  columns: [{ id: "name", width: 140, visible: true }],
  sort: { id: "name", direction: "asc" },
};

const table = {
  columns: [{ id: "name" as const, label: "Name", render: (row: string) => row }],
  view,
  defaults: view,
  label: "Articles",
  rows: ["Synthetic article"],
  rowId: (row: string) => row,
  selectedId: null,
  locale: "en" as const,
};

describe("ConfigurableTable presentation", () => {
  it("supports designer headers and pinned static rows without runtime actions", () => {
    const html = renderToStaticMarkup(
      <ConfigurableTable
        {...table}
        presentation={{
          sortColumns: [],
          columnHeader: () => ({ content: <button type="button">Edit name column</button> }),
          columnStyle: () => ({ width: 140, position: "sticky", insetInlineStart: 0 }),
          pin: () => "left",
          align: () => "start",
          format: () => "truncate",
        }}
      />,
    );
    expect(html).toContain("Edit name column");
    expect(html).toContain('data-studio-pin="left"');
    expect(html).toContain('data-studio-format="truncate"');
    expect(html).toContain("Synthetic article");
    expect(html).not.toContain("data-row-selectable");
    expect(html).not.toContain("data-record-row-id");
    expect(html).not.toContain("Columns and sorting");
  });

  it("retains sorting, keyboard row opening and dragging for runtime callers", () => {
    const html = renderToStaticMarkup(
      <ConfigurableTable
        {...table}
        onViewChange={() => {}}
        onSelect={() => {}}
        rowDrag={{ start: () => {}, end: () => {} }}
      />,
    );
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('data-row-selectable="true"');
    expect(html).toContain('data-record-row-id="Synthetic article"');
    expect(html).toContain('draggable="true"');
    expect(html).toContain("Columns and sorting");
  });
});
