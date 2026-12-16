import { describe, expect, it } from "vitest";
import { validateStudioLayout } from "./layout.ts";
import {
  salesRecurringOrdersStandardLayout,
  salesRecurringOrdersStatusId,
  salesRecurringOrdersStudioView,
} from "./sales-recurring-orders.ts";

describe("AP08.43 recurring Sales template Studio view", () => {
  it("registers an owner-scoped synthetic read-only status", () => {
    const view = salesRecurringOrdersStudioView;
    expect(view.complexComponents).toEqual([
      expect.objectContaining({
        id: salesRecurringOrdersStatusId,
        modes: ["view"],
        permission: "sales.settings",
        state: "none",
        preview: "synthetic",
        properties: {},
      }),
    ]);
    expect(view.fields).toEqual([]);
    expect(view.modes).toEqual(["view"]);
    const fallback = salesRecurringOrdersStandardLayout();
    expect(validateStudioLayout(view, fallback, "publish").ok).toBe(true);
    expect(fallback.nodes[0]).toMatchObject({
      kind: "registered",
      componentId: salesRecurringOrdersStatusId,
    });
  });

  it("keeps the native workflow outside published layout controls", () => {
    const standard = salesRecurringOrdersStandardLayout();
    const hidden = validateStudioLayout(
      salesRecurringOrdersStudioView,
      { ...standard, nodes: [] },
      "publish",
    );
    expect(hidden.ok).toBe(true);
    const inventedAction = validateStudioLayout(
      salesRecurringOrdersStudioView,
      {
        ...standard,
        nodes: [
          {
            id: "action",
            kind: "registered",
            componentId: "sales.recurring.orders.approve",
            span: 12,
          },
        ],
      },
      "publish",
    );
    expect(inventedAction.ok).toBe(false);
  });
});
