import { describe, expect, it } from "vitest";
import { quickArticleStudioView as view } from "./inventory-quick.ts";
import {
  type StudioContainerNode,
  type StudioLayout,
  type StudioNode,
  walkStudioNodes,
} from "./layout.ts";
import {
  rebaseStudioPersonalForm,
  type StudioPersonalFormPolicy,
  validateStudioPersonalForm,
} from "./profile-personal.ts";

const policy: StudioPersonalFormPolicy = {
  personalForm: true,
  fieldOrder: true,
  optionalVisibility: true,
  tabOrder: true,
  customGroups: true,
  lockedNodeIds: [],
};

const base = () => structuredClone<StudioLayout>(view.standardLayout);

function item(layout: StudioLayout, id: string): StudioNode {
  const found = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) => id === node.id,
  );
  if (!found) throw new Error(`Fixture node ${id} is missing`);
  return found.node;
}

function region(layout: StudioLayout, id: string): StudioContainerNode {
  const node = item(layout, id);
  if (!("children" in node))
    throw new Error(`Fixture node ${id} is not a region`);
  return node;
}

describe("private Studio form variants", () => {
  it("permits scoped field order, tab order, optional visibility and custom groups", () => {
    const original = base();
    const personal = base();
    region(personal, "quick-article-tabs").children.reverse();
    const identity = region(personal, "master-identity");
    const name = item(personal, "field-name");
    name.span = 12;
    identity.children = identity.children.filter(
      ({ id }) => id !== "field-gtin",
    );
    identity.children.reverse();
    region(personal, "master-content").children.push({
      id: "my-label",
      kind: "group",
      title: "My group",
      span: 12,
      children: [],
    });
    expect(
      validateStudioPersonalForm(view, original, personal, policy).ok,
    ).toBe(true);
    expect(
      validateStudioPersonalForm(view, original, personal, {
        ...policy,
        tabOrder: false,
      }).ok,
    ).toBe(false);
  });

  it("rejects changes within a locked subtree and changes to a containing tab order", () => {
    const original = base();
    const locked = { ...policy, lockedNodeIds: ["master-identity"] };
    const placement = base();
    region(placement, "master-identity").children.reverse();
    expect(
      validateStudioPersonalForm(view, original, placement, locked).ok,
    ).toBe(false);
    const order = base();
    region(order, "quick-article-tabs").children.reverse();
    expect(validateStudioPersonalForm(view, original, order, locked).ok).toBe(
      false,
    );
    const insertion = base();
    region(insertion, "master-identity").children.push({
      id: "custom-group",
      kind: "group",
      title: "Custom group",
      span: 12,
      children: [],
    });
    expect(
      validateStudioPersonalForm(view, original, insertion, locked).ok,
    ).toBe(false);
  });

  it("preserves necessary fields and the registered behavior of complex components", () => {
    const original = base();
    const removal = base();
    region(removal, "master-identity").children = region(
      removal,
      "master-identity",
    ).children.filter(({ id }) => id !== "field-name");
    expect(validateStudioPersonalForm(view, original, removal, policy).ok).toBe(
      false,
    );
    const area = base();
    region(area, "stock-content").children = [];
    expect(validateStudioPersonalForm(view, original, area, policy).ok).toBe(
      false,
    );
    const changedBinding = base();
    const component = item(changedBinding, "panel-stockOverview");
    if (component.kind !== "registered")
      throw new Error("Missing registered component");
    component.componentId = "inventory.article.bundle-usage";
    expect(
      validateStudioPersonalForm(view, original, changedBinding, policy).ok,
    ).toBe(false);
  });

  it("does not apply private edits when the administrator disables them", () => {
    expect(
      validateStudioPersonalForm(view, base(), base(), {
        ...policy,
        personalForm: false,
      }),
    ).toMatchObject({ ok: false });
    const newLayout = base();
    item(newLayout, "field-name").span = 12;
    expect(
      validateStudioPersonalForm(view, base(), newLayout, {
        ...policy,
        fieldOrder: false,
      }).ok,
    ).toBe(false);
  });

  it("rebases a changed field width and retains shared edits in untargeted areas", () => {
    const original = base();
    const personal = base();
    item(personal, "field-name").span = 12;
    const updated = base();
    region(updated, "stock").title = "New stock tab";
    const rebased = rebaseStudioPersonalForm(
      view,
      original,
      personal,
      updated,
      policy,
    );
    expect(rebased).not.toBeNull();
    expect(item(rebased!, "field-name").span).toBe(12);
    expect(region(rebased!, "stock").title).toBe("New stock tab");
  });

  it("detects conflicts when a shared update touches the same ordered region", () => {
    const original = base();
    const personal = base();
    region(personal, "master-identity").children.reverse();
    const updated = base();
    region(updated, "master-identity").children = region(
      updated,
      "master-identity",
    ).children.filter(({ id }) => id !== "field-gtin");
    expect(
      rebaseStudioPersonalForm(view, original, personal, updated, policy),
    ).toBeNull();
  });

  it("keeps a newly required input when the shared update affects another region", () => {
    const original = base();
    const personal = base();
    region(personal, "master-identity").children.reverse();
    const updated = base();
    region(updated, "master-customs").children.push({
      id: "new-field",
      kind: "field",
      fieldId: "erp.article.internalNote",
      span: 12,
    });
    const newDefinition = {
      ...view,
      conditionallyRequiredFields: { edit: ["erp.article.internalNote"] },
    };
    const rebased = rebaseStudioPersonalForm(
      newDefinition,
      original,
      personal,
      updated,
      policy,
    );
    expect(rebased).not.toBeNull();
    expect(item(rebased!, "new-field")).toMatchObject({
      fieldId: "erp.article.internalNote",
    });
  });
  it("restores a hidden optional field with its registered instance ID", () => {
    const original = base();
    const personal = base();
    const existing = item(personal, "field-gtin");
    existing.id = "puck-generated-gtin";
    const result = validateStudioPersonalForm(view, original, personal, policy);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(item(result.layout, "field-gtin")).toMatchObject({
        fieldId: "erp.article.gtin",
      });
      expect(
        [...walkStudioNodes(result.layout.nodes)].some(
          ({ node }) => node.id === "puck-generated-gtin",
        ),
      ).toBe(false);
    }
  });

  it("falls back when a concealed field becomes required by the owning view", () => {
    const original = base();
    const personal = base();
    region(personal, "master-identity").children = region(
      personal,
      "master-identity",
    ).children.filter(({ id }) => id !== "field-gtin");
    expect(
      validateStudioPersonalForm(view, original, personal, policy).ok,
    ).toBe(true);
    const changed = {
      ...view,
      conditionallyRequiredFields: { edit: ["erp.article.gtin"] },
    };
    expect(
      rebaseStudioPersonalForm(changed, original, personal, base(), policy),
    ).toBeNull();
  });
});
