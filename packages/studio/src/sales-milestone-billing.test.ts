import { describe, expect, it } from "vitest";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
} from "./layout.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
} from "./sales-order-record.ts";

function placed(layout: StudioLayout, componentId: string) {
  return [...walkStudioNodes(layout.nodes)].some(
    ({ node }) =>
      node.kind === "registered" && node.componentId === componentId,
  );
}

describe("AP08.44 milestone billing Studio surfaces", () => {
  it.each([salesOrderQuickStudioView, salesOrderDetailStudioView])(
    "$key places the read-only milestone projection only in order viewing mode",
    (view) => {
      const componentId = salesOrderStudioComponentIds.milestoneBilling;
      expect(
        view.complexComponents.find(({ id }) => id === componentId),
      ).toMatchObject({
        modes: ["view"],
        permission: "sales.read",
        state: "none",
        preview: "synthetic",
      });
      expect(
        validateStudioLayout(view, view.standardLayout, "publish").ok,
      ).toBe(true);
      expect(placed(view.standardLayout, componentId)).toBe(true);
    },
  );

  it.each([
    [salesInvoiceQuickStudioView, salesInvoiceQuickDraftStandardLayout("en")],
    [salesInvoiceDetailStudioView, salesInvoiceDetailDraftStandardLayout("de")],
  ] as const)(
    "$key keeps the authorized acceptance source in the native draft editor",
    (view, layout) => {
      const componentId = salesInvoiceComponentIds.milestoneBilling;
      expect(
        view.complexComponents.find(({ id }) => id === componentId),
      ).toMatchObject({
        modes: ["edit", "create"],
        permission: "sales.read",
        state: "none",
        preview: "synthetic",
      });
      expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      expect(placed(layout, componentId)).toBe(true);
      expect(placed(view.standardLayout, componentId)).toBe(false);
    },
  );
});
