import { describe, expect, it } from "vitest";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioNode,
} from "./layout.ts";
import {
  salesDeliveryComponentIds,
  salesDeliveryDetailStudioView,
  salesDeliveryQuickStudioView,
} from "./sales-deliveries.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceDetailDraftStandardLayout,
} from "./sales-invoices.ts";
import {
  salesOfferDetailStudioView,
  salesOfferQuickStudioView,
  salesOfferRecordStudioComponentIds,
} from "./sales-offer-editor.ts";
import {
  salesOrderConfirmationComponents,
  salesOrderConfirmationStudioView,
} from "./sales-order-confirmation.ts";

const views = [
  {
    view: salesOfferQuickStudioView,
    id: salesOfferRecordStudioComponentIds.dispatchStatus,
  },
  {
    view: salesOfferDetailStudioView,
    id: salesOfferRecordStudioComponentIds.dispatchStatus,
  },
  {
    view: salesDeliveryQuickStudioView,
    id: salesDeliveryComponentIds.dispatchStatus,
  },
  {
    view: salesDeliveryDetailStudioView,
    id: salesDeliveryComponentIds.dispatchStatus,
  },
  {
    view: salesInvoiceQuickStudioView,
    id: salesInvoiceComponentIds.dispatchStatus,
  },
  {
    view: salesInvoiceDetailStudioView,
    id: salesInvoiceComponentIds.dispatchStatus,
  },
  {
    view: salesOrderConfirmationStudioView,
    id: salesOrderConfirmationComponents.dispatchStatus,
  },
] as const;

const isPlacement = (node: StudioNode, id: string) =>
  node.kind === "registered" && node.componentId === id;

function withoutPlacement(nodes: StudioNode[], id: string): StudioNode[] {
  return nodes
    .filter((node) => !isPlacement(node, id))
    .map((node) =>
      "children" in node
        ? { ...node, children: withoutPlacement(node.children, id) }
        : node,
    );
}

/* The Designer only receives this authorized placement. Native controls are
 * outside its registry and therefore remain usable with older publications. */
describe("AP08.36 document dispatch registrations", () => {
  it.each(views)("registers read-only status for $view.key", ({ view, id }) => {
    expect(
      view.complexComponents.find((component) => component.id === id),
    ).toMatchObject({
      modes: ["view"],
      views: expect.arrayContaining([view.key]),
      permission: "sales.read",
      preview: "synthetic",
      state: "none",
      properties: {},
      dataNeeds: ["sales.document-output.dispatch"],
    });
    expect(validateStudioLayout(view, view.standardLayout, "publish").ok).toBe(
      true,
    );
    expect(
      [...walkStudioNodes(view.standardLayout.nodes)].filter(({ node }) =>
        isPlacement(node, id),
      ),
    ).toHaveLength(1);
    const legacy = {
      ...view.standardLayout,
      nodes: withoutPlacement(view.standardLayout.nodes, id),
    };
    const validated = validateStudioLayout(view, legacy, "publish");
    expect(validated.ok).toBe(true);
    if (validated.ok)
      expect(
        [...walkStudioNodes(validated.layout.nodes)].some(({ node }) =>
          isPlacement(node, id),
        ),
      ).toBe(false);
  });

  it("keeps invoice draft standards free of dispatch status", () => {
    for (const draft of [
      salesInvoiceQuickDraftStandardLayout("en"),
      salesInvoiceDetailDraftStandardLayout("de"),
    ]) {
      expect(
        [...walkStudioNodes(draft.nodes)].some(({ node }) =>
          isPlacement(node, salesInvoiceComponentIds.dispatchStatus),
        ),
      ).toBe(false);
    }
  });
});
