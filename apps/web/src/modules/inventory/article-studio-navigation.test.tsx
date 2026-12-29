import { describe, expect, it } from "vitest";
import {
  fullArticleStandardLayout,
  fullArticleStudioView,
} from "../../../../../packages/studio/src/inventory-full.ts";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
} from "../../../../../packages/studio/src/layout.ts";
import { findStudioComponent } from "@/platform/studio/layout-navigation";
import {
  articlePricingComponentIds as pricing,
  withArticleStudioNavigation,
} from "./article-studio-navigation";

describe("full Studio article navigation", () => {
  it.each(["de", "en"] as const)(
    "delivers the pricing group and sales channels in %s",
    (locale) => {
      const standard = fullArticleStandardLayout(locale);
      expect(validateStudioLayout(fullArticleStudioView, standard).ok).toBe(
        true,
      );
      expect(standard.nodes[0]).toMatchObject({
        kind: "navigation",
        children: [
          { id: "overview" },
          { id: "master" },
          {
            id: "pricing-group",
            children: [
              { id: "article-price-summary" },
              { id: "pricing-sales" },
              { id: "pricing-purchase" },
              { id: "pricing-conditions" },
              { id: "pricing-calculation" },
              { id: "pricing-history" },
            ],
          },
          { id: "content" },
          { id: "classification-group" },
          { id: "stock-group" },
          { id: "sources" },
          { id: "variants" },
          { id: "bom" },
          { id: "relations" },
          { id: "media-group" },
          {
            id: "sales-channels",
            title: locale === "de" ? "Verkaufskanäle" : "Sales channels",
            children: [{ componentId: "inventory.article.commerce-channels" }],
          },
          { id: "safety" },
        ],
      });
      expect(withArticleStudioNavigation(standard, locale)).toBe(standard);
      for (const id of Object.values(pricing)) {
        expect(
          findStudioComponent(standard.nodes, id)?.map(({ id }) => id),
        ).toContain("pricing-group");
      }
    },
  );

  it("inserts missing pricing after master data and retains saved placements", () => {
    const saved = fullArticleStandardLayout("en");
    const root = saved.nodes[0];
    if (root.kind !== "navigation") throw new Error("Missing navigation");
    const pricingGroup = root.children.find(({ id }) => id === "pricing-group");
    root.children = root.children.filter((node) => node !== pricingGroup);
    const before = structuredClone(saved);
    const completed = withArticleStudioNavigation(saved, "en");
    expect(saved).toEqual(before);
    const navigation = completed.nodes[0];
    if (navigation.kind !== "navigation") throw new Error("Missing navigation");
    expect(navigation.children.slice(0, 4).map(({ id }) => id)).toEqual([
      "overview",
      "master",
      "pricing-group",
      "content",
    ]);
    expect(
      navigation.children.filter(({ id }) => id !== "pricing-group"),
    ).toEqual(root.children);

    if (pricingGroup?.kind !== "navGroup")
      throw new Error("Missing pricing group");
    pricingGroup.title = "My pricing";
    root.children.push(pricingGroup);
    expect(withArticleStudioNavigation(saved, "de")).toBe(saved);
  });

  it("adds missing pricing in the existing group without moving custom placements", () => {
    const layout: StudioLayout = {
      schemaVersion: 2,
      layoutType: "tree",
      nodes: [
        {
          id: "profile-nav",
          kind: "navigation",
          span: 12,
          children: [
            {
              id: "profile-main",
              kind: "navItem",
              span: 12,
              title: "Main",
              isDefault: true,
              children: [
                {
                  id: "field-name",
                  kind: "field",
                  fieldId: "erp.article.name",
                  span: 12,
                },
              ],
            },
            {
              id: "pricing-group",
              kind: "navGroup",
              span: 12,
              title: "Custom prices",
              children: [
                {
                  id: "pricing-purchase",
                  kind: "navItem",
                  span: 12,
                  title: "My sales",
                  children: [
                    {
                      id: "custom-sales",
                      kind: "registered",
                      componentId: pricing["pricing-sales"],
                      span: 12,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const before = structuredClone(layout);
    const completed = withArticleStudioNavigation(layout, "en");
    expect(layout).toEqual(before);
    const salesPath = (nodes: StudioLayout["nodes"]) =>
      findStudioComponent(nodes, pricing["pricing-sales"])?.map(({ id }) => id);
    expect(salesPath(completed.nodes)).toEqual(salesPath(layout.nodes));
    const purchasePath = findStudioComponent(
      completed.nodes,
      pricing["pricing-purchase"],
    );
    expect(purchasePath?.map(({ id }) => id)).toContain("pricing-group");
    expect(purchasePath?.find(({ kind }) => kind === "navItem")?.id).not.toBe(
      "pricing-purchase",
    );
    const placed = [...walkStudioNodes(completed.nodes)].filter(
      ({ node }) => node.kind === "registered",
    );
    expect(placed).toHaveLength(fullArticleStudioView.complexComponents.length);
    expect(
      findStudioComponent(completed.nodes, "inventory.article.safety")?.map(
        ({ id }) => id,
      ),
    ).toContain("article-additional-sections");
    expect(withArticleStudioNavigation(completed, "en")).toBe(completed);
  });

  it("keeps a legacy form intact as the default destination of the same rail", () => {
    const layout: StudioLayout = {
      schemaVersion: 1,
      nodes: [
        {
          id: "field-name",
          kind: "field",
          fieldId: "erp.article.name",
          span: 12,
        },
      ],
    };
    const completed = withArticleStudioNavigation(layout, "en");
    expect(completed.nodes[0]).toMatchObject({
      kind: "navigation",
      children: [
        { kind: "navItem", isDefault: true, children: layout.nodes },
        { kind: "navGroup", id: "pricing-group" },
        { kind: "navGroup", id: "article-additional-sections" },
      ],
    });
  });
});
