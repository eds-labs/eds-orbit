import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  canUseSalesOfferDraftStudioLayout,
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferLineEditorId,
  salesOfferQuickDraftStandardLayout,
  salesOfferQuickStudioView,
  salesOfferTotalsId,
} from "./sales-offer-editor.ts";
import {
  canUseSalesOrderDraftStudioLayout,
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderDraftLineEditorId,
  salesOrderDraftStandardLayout,
  salesOrderDraftTotalsId,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
} from "./sales-order-record.ts";

const editors = [
  {
    view: salesOfferDetailStudioView,
    standard: salesOfferDraftStandardLayout,
    lineEditor: salesOfferLineEditorId,
    totals: salesOfferTotalsId,
  },
  {
    view: salesOrderDetailStudioView,
    standard: salesOrderDraftStandardLayout,
    lineEditor: salesOrderDraftLineEditorId,
    totals: salesOrderDraftTotalsId,
  },
] as const;

describe("AP08.05 Sales document editor Studio registry", () => {
  it.each(editors)(
    "registers native lines and server totals in the standard $view.key",
    ({ view, standard, lineEditor, totals }) => {
      expect(view.complexComponents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: lineEditor, state: "shared" }),
          expect.objectContaining({ id: totals, state: "none" }),
        ]),
      );
      for (const id of [lineEditor, totals]) {
        expect(
          view.complexComponents.find((component) => component.id === id),
        ).toMatchObject({
          views: [view.key],
          entities: [view.entity],
          modes: ["create", "edit"],
          permission: "sales.write",
          repeatable: false,
          preview: "synthetic",
        });
      }
      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        const placed = [...walkStudioNodes(layout.nodes)].flatMap(({ node }) =>
          node.kind === "registered" ? [node.componentId] : [],
        );
        expect(placed.indexOf(lineEditor)).toBeGreaterThanOrEqual(0);
        expect(placed.indexOf(totals)).toBe(placed.indexOf(lineEditor) + 1);
      }
    },
  );

  it("keeps the offer's native required controls available if a custom layout only has totals", () => {
    const layout = salesOfferDraftStandardLayout("en");
    expect(canUseSalesOfferDraftStudioLayout(layout)).toBe(true);
    const totals = {
      ...layout,
      nodes: layout.nodes.filter(
        (node) =>
          node.kind === "registered" && node.componentId === salesOfferTotalsId,
      ),
    };
    expect(
      validateStudioLayout(salesOfferDetailStudioView, totals, "publish").ok,
    ).toBe(true);
    expect(canUseSalesOfferDraftStudioLayout(totals)).toBe(false);
    const lines = {
      ...layout,
      nodes: layout.nodes.filter(
        (node) =>
          node.kind === "registered" &&
          node.componentId === salesOfferLineEditorId,
      ),
    };
    expect(
      validateStudioLayout(salesOfferDetailStudioView, lines, "publish").ok,
    ).toBe(true);
    expect(canUseSalesOfferDraftStudioLayout(lines)).toBe(true);
  });

  it("places native customer, address, positions and totals together in both full draft modes", () => {
    for (const locale of ["de", "en"] as const) {
      const layout = salesOrderDraftStandardLayout(locale);
      const placements = [...walkStudioNodes(layout.nodes)];
      expect(layout.layoutType).toBe("form");
      expect(
        placements.every(({ node }) => !["navItem", "tab"].includes(node.kind)),
      ).toBe(true);
      expect(
        validateStudioLayout(salesOrderDetailStudioView, layout, "publish").ok,
      ).toBe(true);
      expect(canUseSalesOrderDraftStudioLayout(layout, "create")).toBe(true);
      expect(canUseSalesOrderDraftStudioLayout(layout, "edit")).toBe(true);
      const quick = [
        ...walkStudioNodes(salesOrderQuickDraftStandardLayout(locale).nodes),
      ];
      expect(
        quick.some(
          ({ node }) =>
            node.kind === "tab" && node.id === "positions" && node.isDefault,
        ),
      ).toBe(true);
    }
  });

  it("keeps an AP08.04 order layout without totals valid for create, edit and the read view", () => {
    const priorOrder = salesOrderDetailStandardLayout("en");
    const positions = [...walkStudioNodes(priorOrder.nodes)].find(
      ({ node }) => node.id === "positions",
    )?.node;
    if (positions?.kind !== "navItem")
      throw new Error("Missing positions section");
    positions.children = positions.children.filter(
      (node) =>
        node.kind !== "registered" ||
        node.componentId !== salesOrderDraftTotalsId,
    );
    expect(
      validateStudioLayout(salesOrderDetailStudioView, priorOrder, "publish")
        .ok,
    ).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(priorOrder, "create")).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(priorOrder, "edit")).toBe(true);
    expect(
      salesOrderQuickStudioView.complexComponents.find(
        ({ id }) => id === salesOrderDraftTotalsId,
      ),
    ).toMatchObject({ modes: ["edit"] });
  });

  it("rejects components that belong to another kind of Sales document", () => {
    const offer = salesOfferDraftStandardLayout("en");
    const line = offer.nodes.find(
      (node) =>
        node.kind === "registered" &&
        node.componentId === salesOfferLineEditorId,
    );
    if (line?.kind !== "registered") throw new Error("Missing line editor");
    line.componentId = salesOrderDraftLineEditorId;
    expect(
      validateStudioLayout(salesOfferDetailStudioView, offer, "publish").ok,
    ).toBe(false);
  });

  it("records the two detail keys, guarded modes and native bindings in the coverage catalog", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.05-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.views).toMatchObject(
      editors.map(({ view, lineEditor, totals }) => ({
        viewKey: view.key,
        registeredModes:
          view.key === salesOfferDetailStudioView.key
            ? ["create", "edit"]
            : view.modes,
        components: [
          {
            id: lineEditor,
            status: "native",
            required: true,
            permission: "sales.write",
            modes: ["create", "edit"],
          },
          {
            id: totals,
            status: "native",
            required: false,
            permission: "sales.write",
            modes: ["create", "edit"],
          },
        ],
      })),
    );
  });
});

describe("AP08.07 Commercial quantity Studio coverage", () => {
  it("maps editor and frozen projection to their existing guarded components", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.07-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const views = [
      {
        view: salesOfferDetailStudioView,
        ids: [salesOfferLineEditorId, salesOfferTotalsId],
      },
      ...[salesOrderDetailStudioView, salesOrderQuickStudioView].map(
        (view) => ({
          view,
          ids: [
            salesOrderStudioComponentIds.positions,
            salesOrderDraftLineEditorId,
            salesOrderDraftTotalsId,
          ],
        }),
      ),
    ];
    expect(coverage.views).toMatchObject(
      views.map(({ view, ids }) => ({
        viewKey: view.key,
        modes:
          view.key === salesOfferDetailStudioView.key
            ? ["create", "edit"]
            : view.modes,
        components: ids,
      })),
    );
    for (const { view, ids } of views) {
      expect(
        validateStudioLayout(view, view.standardLayout, "publish").ok,
      ).toBe(true);
      for (const id of ids) {
        const readOnly = id === salesOrderStudioComponentIds.positions;
        expect(
          view.complexComponents.find((component) => component.id === id),
        ).toMatchObject({
          views: expect.arrayContaining([view.key]),
          permission: readOnly ? "sales.read" : "sales.write",
          preview: "synthetic",
          description: {
            en: expect.stringMatching(
              /commercial sales quantit|sales quantity|frozen sales unit/u,
            ),
          },
        });
      }
    }
  });
});

describe("AP08-UX.04 position matrix Studio coverage", () => {
  it("uses the registered write components in both draft presentations", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.04-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const quick = [
      {
        view: salesOfferQuickStudioView,
        standard: salesOfferQuickDraftStandardLayout,
        lineEditor: salesOfferLineEditorId,
        totals: salesOfferTotalsId,
      },
      {
        view: salesOrderQuickStudioView,
        standard: salesOrderQuickDraftStandardLayout,
        lineEditor: salesOrderDraftLineEditorId,
        totals: salesOrderDraftTotalsId,
      },
    ] as const;
    expect(coverage.views).toHaveLength(4);
    for (const { view, standard, lineEditor, totals } of [
      ...editors,
      ...quick,
    ]) {
      const covered = coverage.views.find(
        ({ viewKey }: { viewKey: string }) => viewKey === view.key,
      );
      expect(covered?.components).toEqual([lineEditor, totals]);
      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        const components = [...walkStudioNodes(layout.nodes)].flatMap(
          ({ node }) => (node.kind === "registered" ? [node.componentId] : []),
        );
        expect(components).toEqual(expect.arrayContaining(covered.components));
      }
      for (const id of covered.components) {
        const registered = view.complexComponents.find(
          (component) => component.id === id,
        );
        expect(registered).toMatchObject({
          views: [view.key],
          permission: "sales.write",
          preview: "synthetic",
          modes: covered.modes,
        });
      }
    }
  });
});
