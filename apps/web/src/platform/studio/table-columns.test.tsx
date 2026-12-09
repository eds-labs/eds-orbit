import { describe, expect, it } from "vitest";
import { articleListTable } from "../../../../../packages/studio/src/table-references.ts";
import { validateStudioTableLayout } from "../../../../../packages/studio/src/table.ts";
import {
  moveStudioColumn,
  studioColumnStyle,
  studioVisibleColumns,
  updateStudioColumn,
} from "./table-columns";

const standard = articleListTable.standardLayout;

describe("Studio table column presentation", () => {
  it("moves columns without modifying the input and preserves protected identity", () => {
    const result = moveStudioColumn(standard, "available", "sku");
    expect(result.columns[0]!.id).toBe("available");
    expect(standard.columns[0]!.id).toBe("sku");
    expect(moveStudioColumn(result, "unknown", "sku")).toBe(result);
    expect(validateStudioTableLayout(articleListTable, result).ok).toBe(true);
    expect(
      validateStudioTableLayout(
        articleListTable,
        updateStudioColumn(result, "name", { visible: false }),
      ).ok,
    ).toBe(false);
  });

  it("keeps pinned columns in their respective groups and excludes hidden widths", () => {
    const visible = studioVisibleColumns({
      ...standard,
      columns: [
        { id: "one", visible: true, width: 110, pin: "left" },
        { id: "main", visible: true, width: 170 },
        { id: "hidden", visible: false, width: 300, pin: "left" },
        { id: "two", visible: true, width: 90, pin: "left" },
        { id: "three", visible: true, width: 130, pin: "right" },
        { id: "four", visible: true, width: 155, pin: "right" },
      ],
    });
    expect(visible.map(({ id }) => id)).toEqual([
      "one",
      "two",
      "main",
      "three",
      "four",
    ]);
    expect(studioColumnStyle(visible, "two")).toMatchObject({
      insetInlineStart: 110,
      width: 90,
    });
    expect(studioColumnStyle(visible, "three")).toMatchObject({
      insetInlineEnd: 155,
      width: 130,
    });
    expect(studioColumnStyle(visible, "main").position).toBeUndefined();
  });
});
