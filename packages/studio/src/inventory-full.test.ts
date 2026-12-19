import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { advancedArticleStudioView, articleStudioView } from "./inventory.ts";
import {
  fullArticleStandardLayout,
  fullArticleStudioView,
} from "./inventory-full.ts";
import { fullArticleStudioComponentIds } from "./inventory-full-components.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";

const view = fullArticleStudioView;

describe("full article Studio registry", () => {
  it("keeps the existing pilot IDs and publishes its own complete localized standard", () => {
    expect(view.key).not.toBe(articleStudioView.key);
    expect(view.fields.map(({ id }) => id)).toEqual(
      expect.arrayContaining(articleStudioView.fields.map(({ id }) => id)),
    );
    expect(view.complexComponents.map(({ id }) => id)).toEqual(
      expect.arrayContaining(
        advancedArticleStudioView.complexComponents.map(({ id }) => id),
      ),
    );
    const names = (
      nodes: ReturnType<typeof fullArticleStandardLayout>["nodes"],
    ) => [...walkStudioNodes(nodes)].map(({ node }) => node);
    const de = names(fullArticleStandardLayout("de").nodes);
    const en = names(view.standardLayout.nodes);
    expect(de.map(({ id }) => id)).toEqual(en.map(({ id }) => id));
    for (const locale of ["de", "en"] as const)
      expect(
        validateStudioLayout(view, fullArticleStandardLayout(locale), "publish")
          .ok,
      ).toBe(true);
    const fields = en.flatMap((node) =>
      node.kind === "field" ? [node.fieldId] : [],
    );
    const components = en.flatMap((node) =>
      node.kind === "registered" ? [node.componentId] : [],
    );
    expect(fields.sort()).toStrictEqual(view.fields.map(({ id }) => id).sort());
    expect(components.sort()).toStrictEqual(
      view.complexComponents.map(({ id }) => id).sort(),
    );
    expect(new Set(fields).size).toBe(fields.length);
    expect(new Set(components).size).toBe(components.length);
  });

  it("limits scope by owning module, existing edit mode and explicit component metadata", () => {
    expect(view.modes).toStrictEqual(["view", "edit"]);
    expect(
      view.fields.every((item) => item.readPermission === "inventory.read"),
    ).toBe(true);
    expect(
      view.fields.every(
        (item) =>
          item.writePermission === null ||
          item.writePermission === "inventory.write",
      ),
    ).toBe(true);
    const get = (key: keyof typeof fullArticleStudioComponentIds) =>
      view.complexComponents.find(
        ({ id }) => id === fullArticleStudioComponentIds[key],
      );
    expect(get("stockBooking")).toMatchObject({
      state: "own",
      permission: "inventory.write",
      preview: "synthetic",
      modes: ["edit"],
    });
    expect(get("pricingOverview")).toMatchObject({
      state: "none",
      permission: "inventory.read",
      preview: "synthetic",
    });
    expect(get("pricingSales")).toMatchObject({
      permission: "sales.pricing.read",
      license: "module:sales",
    });
    expect(get("pricingPurchase")).toMatchObject({
      permission: "purchasing.read",
      license: "module:purchasing",
      preview: "synthetic",
    });
    expect(get("supplierSources")).toMatchObject({
      permission: "purchasing.read",
      license: expect.any(String),
      preview: "synthetic",
    });
    expect(
      view.complexComponents.every(
        (item) =>
          item.views.includes(view.key) && item.entities.includes("article"),
      ),
    ).toBe(true);
  });

  it("keeps the machine-readable audit in sync with both registries", () => {
    const artifact = new URL(
      "../../../docs/erp/requirements/orbit-studio-03-coverage.json",
      import.meta.url,
    );
    const coverage = JSON.parse(readFileSync(artifact, "utf8")) as {
      schemaVersion: number;
      viewKey: string;
      entries: {
        id: string;
        kind: string;
        studioStatus: string;
        componentId?: string;
        integration: string;
      }[];
    };
    expect(coverage.schemaVersion).toBe(1);
    expect(coverage.viewKey).toBe(view.key);
    expect(new Set(coverage.entries.map(({ id }) => id)).size).toBe(
      coverage.entries.length,
    );
    const registered = (kind: string) =>
      coverage.entries
        .filter(
          (entry) => entry.kind === kind && entry.studioStatus === "registered",
        )
        .map(({ id }) => id)
        .sort();
    const componentIds = view.complexComponents.map(({ id }) => id).sort();
    expect(registered("field")).toEqual(view.fields.map(({ id }) => id).sort());
    expect(registered("component")).toEqual(componentIds);
    const members = coverage.entries.filter(
      ({ studioStatus }) => studioStatus === "inside-component",
    );
    for (const { componentId } of members)
      expect(componentIds).toContain(componentId);
    const exceptions = coverage.entries.filter(
      ({ kind }) => kind === "protected" || kind === "unavailable",
    );
    expect(exceptions.every(({ integration }) => integration.length > 0)).toBe(
      true,
    );
  });

  it("rejects a layout that guards the customs code needed by the article edit contract", () => {
    const layout = fullArticleStandardLayout("en");
    const entry = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "origin",
    )!.node;
    entry.rule = {
      op: "eq",
      sourceId: "inventory.article.type",
      value: "stock",
    };
    const result = validateStudioLayout(view, layout, "publish");
    if (result.ok)
      throw new Error(
        "The customs code must stay reachable in every edit context",
      );
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: "field-customsCode" }),
      ]),
    );
  });
});
