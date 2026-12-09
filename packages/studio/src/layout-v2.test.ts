import { describe, expect, it } from "vitest";
import { articleStudioView } from "./inventory.ts";
import {
  changeStudioLayoutType,
  cloneStudioBranch,
  evaluateStudioCondition,
  migrateStudioLayout,
  studioChildAllowed,
  validateStudioLayout,
  walkStudioNodes,
  type StudioCondition,
  type StudioContainerNode,
  type StudioLayout,
  type StudioNode,
  type StudioView,
} from "./layout.ts";

const title = (name: string) => ({ de: name, en: name });

const complex = {
  id: "inventory.article.stock",
  label: title("Stock"),
  category: "table",
  entities: ["article"],
  views: [articleStudioView.key],
  modes: ["view", "edit"],
  permission: "inventory.read",
  minSpan: 8,
  defaultSpan: 12,
  properties: {
    summary: { type: "boolean", label: title("Summary"), required: true },
  },
  repeatable: false,
  dataNeeds: ["article.positions"],
  state: "none",
  preview: "synthetic",
  version: 1,
} as const;

const typeSource = "article.kind";
const thresholdSource = "article.threshold";
const flagsSource = "article.flags";
const view: StudioView = {
  ...articleStudioView,
  layoutTypes: ["form", "tabs", "tree", "hybrid"],
  conditionSources: [
    {
      id: typeSource,
      label: title("Type"),
      type: "enum",
      values: ["goods", "service"],
    },
    { id: thresholdSource, label: title("Threshold"), type: "number" },
    {
      id: flagsSource,
      label: title("Flags"),
      type: "enumList",
      values: ["stock", "shipping"],
    },
  ],
  complexComponents: [complex],
};

const field = (id: string, fieldId = "erp.article.name"): StudioNode => ({
  id,
  kind: "field",
  fieldId,
  span: 6,
});
const box = (
  kind: StudioContainerNode["kind"],
  id: string,
  children: StudioNode[],
  rest: Partial<StudioContainerNode> = {},
): StudioContainerNode => ({
  id,
  kind,
  span: 12,
  title: id,
  children,
  ...rest,
});

function tab(
  id: string,
  children: StudioNode[],
  rest: Partial<StudioContainerNode> = {},
) {
  return box(
    "tab",
    id,
    [{ id: id + "-content", kind: "tabContent", span: 12, children }],
    rest,
  );
}

function nav(children: StudioNode[]) {
  return box("navigation", "navigation", children);
}

function goodHybrid(): StudioLayout {
  return {
    schemaVersion: 2,
    layoutType: "hybrid",
    nodes: [
      nav([
        box(
          "navItem",
          "master",
          [
            box("tabs", "master-tabs", [
              tab(
                "identity",
                [box("collapse", "identity-group", [field("name")])],
                { isDefault: true },
              ),
              tab("codes", [field("gtin", "erp.article.gtin")]),
            ]),
            box(
              "navItem",
              "stock",
              [
                {
                  id: "stock-component",
                  kind: "registered",
                  componentId: complex.id,
                  span: 8,
                  props: { summary: true },
                },
              ],
              { rule: { op: "eq", sourceId: typeSource, value: "goods" } },
            ),
          ],
          { isDefault: true },
        ),
      ]),
    ],
  };
}

describe("Orbit Studio schema v2", () => {
  it("accepts a hybrid of navigation, tabs, nested groups, and a registered component", () => {
    const layout = goodHybrid();
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: true,
      layout,
    });
    const children = [...walkStudioNodes(layout.nodes)];
    expect(
      children
        .find(({ node }) => node.id === "name")
        ?.ancestors.map(({ id }) => id),
    ).toEqual([
      "navigation",
      "master",
      "master-tabs",
      "identity",
      "identity-content",
      "identity-group",
    ]);
  });

  it("passes independent form, tabs and tree roots and gates advanced layouts per view", () => {
    for (const type of ["form", "tabs", "tree"] as const) {
      const converted = changeStudioLayoutType(
        articleStudioView.standardLayout,
        type,
      );
      expect(converted).toMatchObject({ schemaVersion: 2, layoutType: type });
      expect(validateStudioLayout(view, converted).ok).toBe(true);
      expect(
        validateStudioLayout({ ...view, layoutTypes: ["hybrid"] }, converted)
          .ok,
      ).toBe(false);
      expect(
        validateStudioLayout({ ...view, layoutTypes: undefined }, converted).ok,
      ).toBe(false);
    }
    expect(
      validateStudioLayout(
        { ...view, layoutTypes: undefined },
        articleStudioView.standardLayout,
      ).ok,
    ).toBe(true);
  });

  it("projects flat tabs into a tree and back without changing field IDs or conditions", () => {
    const rule = { op: "eq", sourceId: typeSource, value: "goods" } as const;
    const source: StudioLayout = {
      schemaVersion: 2,
      layoutType: "tabs",
      nodes: [
        box("tabs", "tabs", [
          tab("master", [field("name")], { isDefault: true }),
          tab("codes", [field("gtin", "erp.article.gtin")], { rule }),
        ]),
      ],
    };
    const tree = changeStudioLayoutType(source, "tree");
    if (!tree) throw new Error("Missing converted tree");
    expect(validateStudioLayout(view, tree).ok).toBe(true);
    expect(
      [...walkStudioNodes(tree.nodes)].find(({ node }) => node.id === "codes")
        ?.node,
    ).toMatchObject({ kind: "navItem", rule });
    const tabsAgain = changeStudioLayoutType(tree, "tabs", "de");
    if (!tabsAgain) throw new Error("Missing converted tabs");
    expect(validateStudioLayout(view, tabsAgain).ok).toBe(true);
    expect(
      [...walkStudioNodes(tabsAgain.nodes)]
        .filter(({ node }) => node.kind === "field")
        .map(({ node }) => node.id),
    ).toEqual(["name", "gtin"]);
  });

  it("allows an optional conditional navigation branch with its own reachable tab", () => {
    const layout = goodHybrid();
    const root = layout.nodes[0];
    if (!("children" in root)) throw new Error("Missing navigation root");
    root.children.push(
      box(
        "navItem",
        "optional",
        [
          box("tabs", "optional-tabs", [
            tab("optional-tab", [
              {
                id: "optional-heading",
                kind: "heading",
                span: 12,
                title: "Optional",
              },
            ]),
          ]),
        ],
        { rule: { op: "eq", sourceId: typeSource, value: "goods" } },
      ),
    );
    expect(validateStudioLayout(view, layout).ok).toBe(true);
  });

  it("rejects illegal placement, incompatible root types and duplicate IDs", () => {
    expect(studioChildAllowed("tabs", "field")).toBe(false);
    expect(studioChildAllowed("tabContent", "field")).toBe(true);
    expect(studioChildAllowed("navItem", "tabs")).toBe(true);
    expect(studioChildAllowed("navGroup", "field")).toBe(false);
    const layout = goodHybrid();
    expect(
      validateStudioLayout(view, { ...layout, layoutType: "tree" }).ok,
    ).toBe(false);
    layout.nodes.push({ id: "navigation", kind: "divider", span: 12 });
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({
          nodeId: "navigation",
          message: "Duplicate component ID.",
        }),
      ]),
    });
    const illegal = goodHybrid();
    const tabs = [...walkStudioNodes(illegal.nodes)].find(
      ({ node }) => node.id === "master-tabs",
    )?.node;
    if (!tabs || !("children" in tabs))
      throw new Error("Missing test tabs node");
    tabs.children.unshift(field("unexpected-field", "erp.article.sku"));
    expect(validateStudioLayout(view, illegal, "draft").ok).toBe(false);
  });

  it("accepts actionable warnings while rejecting a malformed tab and competing defaults", () => {
    const layout = goodHybrid();
    const tabs = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "master-tabs",
    )?.node;
    if (!tabs || !("children" in tabs))
      throw new Error("Missing test tabs node");
    tabs.children.push(tab("empty", [box("group", "empty-group", [])]));
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: true,
      warnings: expect.arrayContaining([
        expect.objectContaining({ nodeId: "empty-group" }),
      ]),
    });
    tabs.children.push(box("tab", "invalid-tab", [], { isDefault: true }));
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ nodeId: "invalid-tab" }),
        expect.objectContaining({ nodeId: "master-tabs" }),
      ]),
    });
  });

  it("rejects mode and condition restrictions on a potentially required field or ancestor", () => {
    const layout = goodHybrid();
    const identity = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "identity",
    )?.node;
    if (!identity) throw new Error("Missing test tab");
    identity.rule = { op: "eq", sourceId: typeSource, value: "goods" };
    expect(validateStudioLayout(view, layout, "draft").ok).toBe(true);
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ nodeId: "name" }),
      ]),
    });
    delete identity.rule;
    expect(
      validateStudioLayout(
        {
          ...view,
          conditionallyRequiredFields: { edit: ["erp.article.gtin"] },
        },
        layout,
      ).ok,
    ).toBe(true);
    const modes = {
      ...view,
      modes: ["create", "edit"] as const,
      conditionallyRequiredFields: { create: ["erp.article.name"] },
    };
    expect(validateStudioLayout(modes, layout)).toMatchObject({ ok: false });
    expect(
      validateStudioLayout(
        {
          ...modes,
          fields: view.fields.map((item) =>
            item.id === "erp.article.name" || item.id === "erp.article.gtin"
              ? ({ ...item, modes: ["create", "edit"] } as const)
              : item,
          ),
        },
        layout,
      ).ok,
    ).toBe(true);
  });

  it("checks component eligibility, instance count, and property types", () => {
    const layout = goodHybrid();
    const stock = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.kind === "registered",
    )?.node;
    if (stock?.kind !== "registered") throw new Error("Missing test component");
    stock.props = { summary: "false" };
    expect(validateStudioLayout(view, layout, "draft").ok).toBe(false);
    stock.props = { arbitraryAction: "ignore" };
    expect(validateStudioLayout(view, layout, "draft").ok).toBe(false);
    stock.props = { summary: false };
    expect(
      validateStudioLayout({ ...view, complexComponents: [] }, layout).ok,
    ).toBe(false);
    stock.span = 6;
    expect(validateStudioLayout(view, layout).ok).toBe(false);
    stock.span = 12;
    const nav = layout.nodes[0];
    if (!("children" in nav)) throw new Error("Missing navigation");
    nav.children.push(
      box("navItem", "other-stock", [{ ...stock, id: "duplicate-stock" }]),
    );
    expect(validateStudioLayout(view, layout)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        expect.objectContaining({ nodeId: "duplicate-stock" }),
      ]),
    });
  });

  it("migrates a v1 arrangement deterministically and preserves legacy validation and metadata", () => {
    const old: StudioLayout = {
      schemaVersion: 1,
      nodes: [
        box("group", "legacy", [
          field("gtin", "erp.article.gtin"),
          field("name"),
        ]),
      ],
    };
    expect(validateStudioLayout(view, old)).toEqual({ ok: true, layout: old });
    expect(migrateStudioLayout(view, old)).toEqual(
      migrateStudioLayout(view, structuredClone(old)),
    );
    // v1 did not allow descriptions. The helper above adds only v1 properties.
    const expected = { schemaVersion: 2, layoutType: "form", nodes: old.nodes };
    const migrated = migrateStudioLayout(view, old);
    expect(migrated).toMatchObject({
      ok: true,
      layout: expected,
      information: [expect.anything()],
    });
    expect(old.schemaVersion).toBe(1);
    expect(migrateStudioLayout(view, { ...old, schemaVersion: 99 }).ok).toBe(
      false,
    );
    expect(
      migrateStudioLayout(view, {
        ...old,
        nodes: [field("stale", "erp.article.removed")],
      }).ok,
    ).toBe(false);
    expect(
      migrateStudioLayout(
        {
          ...view,
          conditionallyRequiredFields: {
            edit: ["erp.article.manufacturerPartNumber"],
          },
        },
        old,
      ).ok,
    ).toBe(false);
    expect(
      migrateStudioLayout(
        {
          ...view,
          fields: view.fields.concat({
            ...view.fields[0],
            id: "erp.article.newOptional",
          }),
        },
        old,
      ),
    ).toMatchObject({ ok: true, layout: expected });
  });

  it("copies structure with fresh IDs, excludes single-use fields and refuses a lossy conversion", () => {
    const layout = goodHybrid();
    const branch = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "master",
    )?.node;
    if (!branch) throw new Error("Missing test branch");
    let i = 0;
    const copied = cloneStudioBranch(
      branch,
      layout.nodes,
      view,
      () => "copy-" + ++i,
    );
    if (!copied) throw new Error("Missing copy");
    const tree = [...walkStudioNodes([copied])].map(({ node }) => node);
    expect(new Set(tree.map(({ id }) => id)).size).toBe(tree.length);
    expect(
      tree.every(
        (node) =>
          !("isDefault" in node) &&
          node.kind !== "field" &&
          node.kind !== "registered",
      ),
    ).toBe(true);
    expect(changeStudioLayoutType(layout, "form")).toBeNull();
    expect(
      changeStudioLayoutType(articleStudioView.standardLayout, "hybrid"),
    ).toEqual(
      changeStudioLayoutType(
        structuredClone(articleStudioView.standardLayout),
        "hybrid",
      ),
    );
  });

  it("rejects excessive nesting and records the applicable node ID for invalid conditions", () => {
    const layout = goodHybrid();
    expect(
      validateStudioLayout({ ...view, limits: { depth: 4 } }, layout).ok,
    ).toBe(false);
    expect(
      validateStudioLayout({ ...view, limits: { nodes: 4 } }, layout).ok,
    ).toBe(false);
    const invalid = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "stock",
    )?.node;
    if (!invalid) throw new Error("Missing test condition");
    for (const rule of [
      { op: "eq", sourceId: "not.registered", value: "goods" },
      { op: "eq", sourceId: typeSource, value: "nonexistent" },
      { op: "gt", sourceId: typeSource, value: 1 },
      { op: "empty", sourceId: thresholdSource, value: 0 },
      { op: "contains", sourceId: flagsSource, value: "secret" },
      { op: "and", rules: [] },
    ] as StudioCondition[]) {
      invalid.rule = rule;
      expect(validateStudioLayout(view, layout, "draft")).toMatchObject({
        ok: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ nodeId: "stock" }),
        ]),
      });
    }
  });
});

describe("Studio presentation condition evaluation", () => {
  it("evaluates matching registered scalar expressions, logical groups, and set membership", () => {
    const rule: StudioCondition = {
      op: "and",
      rules: [
        { op: "eq", sourceId: typeSource, value: "goods" },
        {
          op: "or",
          rules: [
            { op: "gt", sourceId: thresholdSource, value: 4 },
            { op: "contains", sourceId: flagsSource, value: "stock" },
          ],
        },
      ],
    };
    expect(
      evaluateStudioCondition(
        rule,
        { [typeSource]: "goods", [thresholdSource]: 5 },
        view.conditionSources,
      ),
    ).toBe(true);
    expect(
      evaluateStudioCondition(
        rule,
        { [typeSource]: "goods", [flagsSource]: ["stock"] },
        view.conditionSources,
      ),
    ).toBe(true);
    expect(
      evaluateStudioCondition(
        rule,
        { [typeSource]: "service", [thresholdSource]: 10 },
        view.conditionSources,
      ),
    ).toBe(false);
    expect(
      evaluateStudioCondition(
        rule,
        { [typeSource]: "goods", [thresholdSource]: "10" },
        view.conditionSources,
      ),
    ).toBe(false);
  });

  it("distinguishes known empty from absent or unauthorized values", () => {
    const empty = { op: "empty", sourceId: typeSource } as const;
    const notGoods = {
      op: "ne",
      sourceId: typeSource,
      value: "goods",
    } as const;
    expect(
      evaluateStudioCondition(
        empty,
        { [typeSource]: null },
        view.conditionSources,
      ),
    ).toBe(true);
    expect(evaluateStudioCondition(empty, {}, view.conditionSources)).toBe(
      false,
    );
    expect(evaluateStudioCondition(notGoods, {}, view.conditionSources)).toBe(
      false,
    );
    expect(
      evaluateStudioCondition(
        notGoods,
        { [typeSource]: "unexpected" },
        view.conditionSources,
      ),
    ).toBe(false);
    expect(
      evaluateStudioCondition(
        notGoods,
        Object.create({ [typeSource]: "service" }),
        view.conditionSources,
      ),
    ).toBe(false);
  });
});
