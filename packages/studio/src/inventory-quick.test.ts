import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  quickPartnerStandardLayout,
  quickPartnerStudioView,
} from "./crm-quick.ts";
import { fullArticleStudioView } from "./inventory-full.ts";
import { fullArticleStudioComponentIds } from "./inventory-full-components.ts";
import {
  quickArticleComponentCoverage,
  quickArticleStandardLayout,
  quickArticleStudioView,
} from "./inventory-quick.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import { articleStockTable } from "./table-references.ts";

const views = [
  { view: quickArticleStudioView, layout: quickArticleStandardLayout },
  { view: quickPartnerStudioView, layout: quickPartnerStandardLayout },
];

const coverage = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/erp/requirements/orbit-studio-05-coverage.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  schemaVersion: number;
  viewKey: string;
  fullViewKey: string;
  fieldIds: string[];
  components: {
    id: string;
    mode: string;
    integration: string;
    tableId?: string;
  }[];
  secondReference: { viewKey: string; components: string[] };
};

describe("quick workspaces", () => {
  it.each(views)(
    "publishes the localized standard for $view.key with stable IDs",
    ({ view, layout }) => {
      const de = layout("de");
      const en = layout("en");
      const ids = (nodes: typeof en.nodes) =>
        [...walkStudioNodes(nodes)].map(({ node }) => node.id);
      expect(ids(de.nodes)).toEqual(ids(en.nodes));
      expect(en.layoutType).toBe("tabs");
      expect(validateStudioLayout(view, en)).toMatchObject({ ok: true });
      expect(validateStudioLayout(view, de)).toMatchObject({ ok: true });
      expect(
        validateStudioLayout(view, { ...en, layoutType: "tree" }),
      ).toMatchObject({ ok: false });
    },
  );

  it("reuses article IDs and audits every full-view component and its save boundary", () => {
    expect(quickArticleStudioView.key).not.toBe(fullArticleStudioView.key);
    expect(quickArticleStudioView.fields).toBe(fullArticleStudioView.fields);
    expect(quickArticleComponentCoverage.map(({ id }) => id).sort()).toEqual(
      fullArticleStudioView.complexComponents.map(({ id }) => id).sort(),
    );
    expect(coverage.schemaVersion).toBe(1);
    expect(coverage.viewKey).toBe(quickArticleStudioView.key);
    expect(coverage.fullViewKey).toBe(fullArticleStudioView.key);
    expect(coverage.fieldIds.sort()).toEqual(
      quickArticleStudioView.fields.map(({ id }) => id).sort(),
    );
    expect(coverage.components.map(({ id, mode }) => ({ id, mode }))).toEqual(
      quickArticleComponentCoverage,
    );
    expect(
      coverage.components.find(
        ({ id }) => id === fullArticleStudioComponentIds.stockPositions,
      ),
    ).toMatchObject({
      mode: "read-only",
      tableId: articleStockTable.id,
    });
    const components = quickArticleStudioView.complexComponents;
    for (const { id, mode } of quickArticleComponentCoverage) {
      const component = components.find((entry) => entry.id === id);
      if (mode === "full-detail-only" || mode === "protected-action") {
        expect(component).toBeUndefined();
      } else {
        expect(component).toMatchObject({
          state: mode === "shared-draft" ? "shared" : mode === "native-action" ? "own" : "none",
          preview: "synthetic",
          views: [quickArticleStudioView.key],
        });
      }
    }
    expect(
      components.find(({ id }) => id === fullArticleStudioComponentIds.pricingOverview),
    ).toMatchObject({
      state: "own",
      permission: "sales.pricing.read",
      license: "module:sales",
    });
    expect(
      components.find(
        ({ id }) => id === fullArticleStudioComponentIds.supplierSources,
      ),
    ).toMatchObject({
      permission: "purchasing.read",
      license: "module:purchasing",
    });
  });

  it("rejects protected or foreign components and layouts that hide conditional required fields", () => {
    const guarded = quickArticleStandardLayout("de");
    const customs = [...walkStudioNodes(guarded.nodes)].find(
      ({ node }) => node.id === "master-customs",
    )?.node;
    if (!customs) throw new Error("Missing customs group");
    customs.rule = {
      op: "eq",
      sourceId: "inventory.article.type",
      value: "stock",
    };
    expect(validateStudioLayout(quickArticleStudioView, guarded)).toMatchObject(
      {
        ok: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ nodeId: "field-customsCode" }),
        ]),
      },
    );
    for (const componentId of [
      fullArticleStudioComponentIds.stockBooking,
      fullArticleStudioComponentIds.safety,
      quickPartnerStudioView.complexComponents[0]!.id,
    ]) {
      const layout = quickArticleStandardLayout("de");
      layout.nodes.push({
        kind: "registered",
        id: "foreign",
        componentId,
        span: 12,
      });
      expect(
        validateStudioLayout(quickArticleStudioView, layout, "draft"),
      ).toMatchObject({
        ok: false,
        issues: expect.arrayContaining([
          expect.objectContaining({
            nodeId: "foreign",
            message: "This registered component is unavailable in this view.",
          }),
        ]),
      });
    }
  });

  it("limits the CRM layout to authorized synthetic read-only components", () => {
    expect(quickPartnerStudioView.modes).toEqual(["view"]);
    expect(quickPartnerStudioView.fields).toEqual([]);
    expect(coverage.secondReference.viewKey).toBe(quickPartnerStudioView.key);
    expect(coverage.secondReference.components).toEqual(
      quickPartnerStudioView.complexComponents.map(({ id }) => id),
    );
    for (const component of quickPartnerStudioView.complexComponents) {
      expect(component).toMatchObject({
        modes: ["view"],
        permission: "crm.read",
        state: "none",
        preview: "synthetic",
      });
    }
  });
});
