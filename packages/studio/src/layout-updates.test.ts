import { describe, expect, it } from "vitest";
import {
  fullArticleStandardLayout,
  fullArticleStudioView as view,
} from "./inventory-full.ts";
import { fullArticleStudioComponentIds as components } from "./inventory-full-components.ts";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
} from "./layout.ts";
import { planStudioLayoutUpdate } from "./layout-updates.ts";
import { rebaseStudioPersonalForm } from "./profile-personal.ts";
import { studioProfilePolicy } from "./profile.ts";

const master: StudioLayout["nodes"] = [
  { id: "my-sku", kind: "field", fieldId: "erp.article.sku", span: 6 },
  {
    id: "my-name",
    kind: "field",
    fieldId: "erp.article.name",
    span: 6,
    label: "My name label",
  },
  {
    id: "my-customs",
    kind: "field",
    fieldId: "erp.article.customsCode",
    span: 6,
  },
];
const pricingIds = Object.entries(components)
  .filter(([name]) => name.startsWith("pricing"))
  .map(([, id]) => id);

function upgrade(layout: StudioLayout) {
  const proposal = planStudioLayoutUpdate(view.key, layout, "de");
  if (proposal.status !== "available")
    throw new Error(`Expected an update, got ${proposal.status}`);
  expect(proposal.updates).toEqual(["inventory.article.detail.pricing.v1"]);
  expect(validateStudioLayout(view, proposal.layout, "publish").ok).toBe(true);
  expect(planStudioLayoutUpdate(view.key, proposal.layout, "en")).toEqual({
    status: "current",
  });
  const panels = [...walkStudioNodes(proposal.layout.nodes)].flatMap(
    ({ node }) => (node.kind === "registered" ? [node.componentId] : []),
  );
  for (const id of pricingIds)
    expect(panels.filter((panel) => panel === id)).toHaveLength(1);
  return proposal.layout;
}

describe("versioned Studio article layout updates", () => {
  it("adds missing placements beside custom navigation and avoids existing IDs", () => {
    const before = fullArticleStandardLayout("en");
    const root = before.nodes[0];
    if (root.kind !== "navigation") throw new Error("Missing navigation");
    const group = root.children.find(({ id }) => id === "pricing-group");
    if (group?.kind !== "navGroup") throw new Error("Missing prices");
    const popular = group.children.find(({ id }) => id === "pricing-sales");
    if (popular?.kind !== "navItem") throw new Error("Missing sales pricing");
    popular.id = "pricing-purchase";
    popular.title = "My sales desk";
    group.children = [popular];
    group.title = "My prices";
    const snapshot = structuredClone(before);
    const next = upgrade(before);
    expect(before).toEqual(snapshot);
    const nextGroup = [...walkStudioNodes(next.nodes)].find(
      ({ node }) => node.id === group.id,
    )?.node;
    expect(nextGroup).toMatchObject({ title: "My prices" });
    if (nextGroup?.kind !== "navGroup")
      throw new Error("Missing updated price group");
    expect(nextGroup.children[0]).toEqual(popular);
    expect(
      nextGroup.children.some(({ id }) => id === "pricing-purchase-1"),
    ).toBe(true);
  });

  it("keeps a tabs layout and its existing tab untouched", () => {
    const before: StudioLayout = {
      schemaVersion: 2,
      layoutType: "tabs",
      nodes: [
        {
          id: "local-tabs",
          kind: "tabs",
          span: 12,
          children: [
            {
              id: "my-tab",
              kind: "tab",
              span: 12,
              title: "Custom details",
              isDefault: true,
              children: [
                {
                  id: "my-tab-content",
                  kind: "tabContent",
                  span: 12,
                  children: master,
                },
              ],
            },
          ],
        },
      ],
    };
    const next = upgrade(before);
    expect(next).toMatchObject({
      layoutType: "tabs",
      nodes: [{ id: "local-tabs" }],
    });
    const [oldRoot] = before.nodes;
    const [newRoot] = next.nodes;
    if (oldRoot.kind !== "tabs" || newRoot.kind !== "tabs")
      throw new Error("Missing tabs");
    expect(newRoot.children[0]).toEqual(oldRoot.children[0]);
    expect(newRoot.children).toHaveLength(7);
  });

  it.each([1, 2] as const)(
    "rebases an individually reordered schema %s form with the new section",
    (schemaVersion) => {
      const base: StudioLayout = {
        schemaVersion,
        ...(schemaVersion === 2 ? { layoutType: "form" } : {}),
        nodes: master,
      };
      const personal = {
        ...base,
        nodes: [master[1], { ...master[0], span: 12 as const }, master[2]],
      };
      const upgraded = upgrade(base);
      expect(upgraded).toMatchObject({ schemaVersion: 2, layoutType: "form" });
      expect(upgraded.nodes.slice(0, master.length)).toEqual(master);
      const policy = studioProfilePolicy({
        personalForm: true,
        fieldOrder: true,
      });
      const rebased = rebaseStudioPersonalForm(
        view,
        base,
        personal,
        upgraded,
        policy,
      );
      expect(rebased?.nodes).toEqual([
        ...personal.nodes,
        upgraded.nodes.at(-1),
      ]);
      expect(
        rebaseStudioPersonalForm(view, base, personal, upgraded, {
          ...policy,
          fieldOrder: false,
        }),
      ).toBeNull();
    },
  );

  it("leaves other views, current layouts and invalid layouts alone", () => {
    expect(
      planStudioLayoutUpdate(view.key, fullArticleStandardLayout("en"), "de"),
    ).toEqual({ status: "current" });
    const invalid: StudioLayout = { schemaVersion: 1, nodes: [] };
    expect(
      planStudioLayoutUpdate("inventory.article.quick", invalid, "en"),
    ).toEqual({ status: "current" });
    expect(planStudioLayoutUpdate(view.key, invalid, "en")).toEqual({
      status: "blocked",
    });
  });
});
