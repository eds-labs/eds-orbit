import { describe, expect, it } from "vitest";
import { articleStudioFields, articleStudioView } from "./inventory.ts";
import {
  studioLayoutLimits,
  studioSpans,
  validateStudioLayout,
  type StudioLayout,
  type StudioNode,
} from "./layout.ts";

const standard = () =>
  structuredClone<StudioLayout>(articleStudioView.standardLayout);
const validate = (input: unknown, mode?: "draft" | "publish") =>
  validateStudioLayout(articleStudioView, input, mode);

describe("Orbit Studio layout contract", () => {
  it("registers eight stable Inventory fields, including immutable stock identity", () => {
    expect(new Set(articleStudioFields.map((field) => field.id)).size).toBe(8);
    expect(articleStudioFields[0]).toMatchObject({
      id: "erp.article.sku",
      readOnlyIn: ["view", "edit"],
      writePermission: null,
    });
    expect(validate(standard())).toEqual({ ok: true, layout: standard() });
  });

  it("accepts reordered fields, supported scales and nested group structures", () => {
    const original = standard();
    const nodes = [...original.nodes].reverse().map((node, index) => ({
      ...node,
      span: studioSpans[index % studioSpans.length],
    }));
    const layout = {
      schemaVersion: 1,
      nodes: [
        {
          id: "basics",
          kind: "section",
          span: 12,
          title: "Basics",
          children: [
            {
              id: "group",
              kind: "group",
              span: 12,
              children: [
                {
                  id: "row",
                  kind: "row",
                  span: 12,
                  children: [
                    { id: "col", kind: "column", span: 12, children: nodes },
                  ],
                },
              ],
            },
            { kind: "divider", id: "divider", span: 12 },
          ],
        },
      ],
    };
    expect(validate(layout)).toEqual({ ok: true, layout });
  });

  it("permits partial drafts and requires all necessary mode-specific fields on publish", () => {
    const original = standard();
    const field = original.nodes.find(
      (node) => node.kind === "field" && node.fieldId === "erp.article.name",
    );
    if (field?.kind !== "field")
      throw new Error("Missing registered name field");
    field.visibility = "view";
    expect(validate(original, "draft").ok).toBe(true);
    expect(validate(original)).toMatchObject({ ok: false });
    expect(validate({ schemaVersion: 1, nodes: [] })).toMatchObject({
      ok: false,
    });

    const regulated = {
      ...articleStudioView,
      conditionallyRequiredFields: { edit: ["erp.article.gtin"] },
    };
    const withoutGtin = {
      ...standard(),
      nodes: standard().nodes.filter(
        (node) => node.kind !== "field" || node.fieldId !== "erp.article.gtin",
      ),
    };
    expect(validateStudioLayout(regulated, withoutGtin)).toMatchObject({
      ok: false,
    });
  });

  it.each([
    { kind: "custom", id: "bad", span: 12 },
    { kind: "field", id: "bad", span: 12, fieldId: "inventory.unregistered" },
    { kind: "field", id: "bad", span: 5, fieldId: "erp.article.name" },
    {
      kind: "field",
      id: "bad",
      span: 12,
      fieldId: "erp.article.name",
      binding: "name",
    },
    { kind: "heading", id: "bad", span: 12, title: "Heading", action: "write" },
  ])(
    "rejects unsupported component properties and references even in drafts",
    (node) => {
      expect(
        validate({ schemaVersion: 1, nodes: [node] }, "draft"),
      ).toMatchObject({ ok: false });
    },
  );

  it("rejects duplicate instance and field IDs and incompatible schema versions", () => {
    const layout = standard();
    const [first, second] = layout.nodes;
    expect(
      validate({
        ...layout,
        nodes: [...layout.nodes, { ...first, id: "another" }],
      }).ok,
    ).toBe(false);
    expect(
      validate({
        ...layout,
        nodes: [...layout.nodes, { ...second, id: first.id }],
      }).ok,
    ).toBe(false);
    expect(validate({ ...layout, schemaVersion: 2 }).ok).toBe(false);
  });

  it("enforces depth, aggregate node count and UTF-8 byte budget", () => {
    const leaf: StudioNode = { id: "leaf", kind: "divider", span: 12 };
    const tooDeep = Array.from({
      length: studioLayoutLimits.depth,
    }).reduce<StudioNode>(
      (child, _, index) => ({
        id: "group-" + index,
        kind: "group",
        span: 12,
        children: [child],
      }),
      leaf,
    );
    expect(
      validate({ schemaVersion: 1, nodes: [tooDeep] }, "draft"),
    ).toMatchObject({ ok: false });
    const children = Array.from(
      { length: studioLayoutLimits.nodes },
      (_, index) => ({
        ...leaf,
        id: "leaf-" + index,
      }),
    );
    expect(
      validate(
        {
          schemaVersion: 1,
          nodes: [{ id: "group", kind: "group", span: 12, children }],
        },
        "draft",
      ),
    ).toMatchObject({ ok: false });
    const text = "語".repeat(studioLayoutLimits.label);
    expect(
      validate(
        {
          schemaVersion: 1,
          nodes: children.map(({ id }) => ({
            id,
            kind: "heading",
            span: 12,
            title: text,
          })),
        },
        "draft",
      ),
    ).toMatchObject({ ok: false });
  });
});
