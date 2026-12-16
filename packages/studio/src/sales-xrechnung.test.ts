import { describe, expect, it } from "vitest";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioNode,
} from "./layout.ts";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";

const statusId = salesInvoiceComponentIds.xrechnungStatus;

function hasStatus(nodes: StudioNode[]) {
  return [...walkStudioNodes(nodes)].some(
    ({ node }) => node.kind === "registered" && node.componentId === statusId,
  );
}

function previousNodes(nodes: StudioNode[]): StudioNode[] {
  return nodes
    .filter(
      (node) => node.kind !== "registered" || node.componentId !== statusId,
    )
    .map((node) =>
      "children" in node
        ? { ...node, children: previousNodes(node.children) }
        : node,
    );
}

describe("AP08.37 invoice Studio projection", () => {
  it.each([salesInvoiceQuickStudioView, salesInvoiceDetailStudioView])(
    "registers the optional read-only status on $key",
    (view) => {
      expect(
        view.complexComponents.find(({ id }) => id === statusId),
      ).toMatchObject({
        modes: ["view"],
        permission: "sales.read",
        preview: "synthetic",
        state: "none",
        repeatable: false,
        dataNeeds: ["sales.invoice.xrechnung.status"],
        properties: {},
      });
      const standard = validateStudioLayout(
        view,
        view.standardLayout,
        "publish",
      );
      expect(standard.ok).toBe(true);
      expect(hasStatus(view.standardLayout.nodes)).toBe(true);
      const legacy = validateStudioLayout(
        view,
        {
          ...view.standardLayout,
          nodes: previousNodes(view.standardLayout.nodes),
        },
        "publish",
      );
      expect(legacy.ok).toBe(true);
      if (legacy.ok) expect(hasStatus(legacy.layout.nodes)).toBe(false);
    },
  );

  it("keeps the issued-document status out of draft standards", () => {
    expect(hasStatus(salesInvoiceQuickDraftStandardLayout("de").nodes)).toBe(
      false,
    );
    expect(hasStatus(salesInvoiceDetailDraftStandardLayout("en").nodes)).toBe(
      false,
    );
  });
});
