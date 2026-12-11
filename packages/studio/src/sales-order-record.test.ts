import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  evaluateStudioCondition,
  migrateStudioLayout,
  validateStudioLayout,
  walkStudioNodes,
  type StudioLayout,
} from "./layout.ts";
import {
  canUseSalesOrderDraftStudioLayout,
  salesOrderDraftAddressEditorId,
  salesOrderDraftLineEditorId,
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderPaymentsAvailableId,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
  salesOrderStudioFieldIds,
} from "./sales-order-record.ts";

const variants = [
  {
    view: salesOrderQuickStudioView,
    standard: salesOrderQuickStandardLayout,
    layoutType: "tabs",
    sectionKind: "tab",
    sections: ["positions", "documents", "overview", "payments"],
    modes: ["view"],
  },
  {
    view: salesOrderDetailStudioView,
    standard: salesOrderDetailStandardLayout,
    layoutType: "tree",
    sectionKind: "navItem",
    sections: ["overview", "positions", "documents", "payments"],
    modes: ["view", "create", "edit"],
  },
] as const;

describe("AP08.02 Sales order Studio registry", () => {
  it.each(variants)(
    "validates $view.key with localized standard navigation",
    ({ view, standard, layoutType, sectionKind, sections, modes }) => {
      expect(view.standardLayout).toEqual(standard("en"));
      expect(view.modes).toEqual(modes);
      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        expect(layout.layoutType).toBe(layoutType);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        const navigation = [...walkStudioNodes(layout.nodes)]
          .map(({ node }) => node)
          .filter((node) => node.kind === sectionKind);
        expect(navigation.map(({ id }) => id)).toEqual(sections);
        expect(
          navigation.filter(
            (node) =>
              (node.kind === "tab" || node.kind === "navItem") &&
              node.isDefault,
          ),
        ).toMatchObject([
          {
            id: "positions",
            title: locale === "de" ? "Positionen" : "Line items",
          },
        ]);
      }
    },
  );

  it.each(variants)(
    "rejects undeclared fields and components in $view.key",
    ({ view }) => {
      const invalidField = structuredClone(view.standardLayout);
      const field = [...walkStudioNodes(invalidField.nodes)].find(
        ({ node }) => node.kind === "field",
      )?.node;
      if (field?.kind !== "field") throw new Error("Missing order field");
      field.fieldId = "sales.order.financeBankAccount";
      expect(validateStudioLayout(view, invalidField, "publish").ok).toBe(
        false,
      );

      const invalidComponent = structuredClone(view.standardLayout);
      const native = [...walkStudioNodes(invalidComponent.nodes)].find(
        ({ node }) => node.kind === "registered",
      )?.node;
      if (native?.kind !== "registered")
        throw new Error("Missing order component");
      native.componentId = "sales.order.bookInvoice";
      expect(validateStudioLayout(view, invalidComponent, "publish").ok).toBe(
        false,
      );
    },
  );

  it.each(variants)(
    "accepts and upgrades a legacy fields-only layout in $view.key",
    ({ view }) => {
      const nodes = [
        {
          id: "legacy-order-number",
          kind: "field",
          fieldId: salesOrderStudioFieldIds.orderNumber,
          span: 6,
        },
      ];
      const layout = migrateStudioLayout(view, { schemaVersion: 1, nodes });
      expect(layout).toMatchObject({
        ok: true,
        layout: { schemaVersion: 2, layoutType: "form", nodes },
      });
    },
  );

  it.each(variants)(
    "guards the Payments register and component in $view.key",
    ({ view }) => {
      const payment = view.complexComponents.find(
        ({ id }) => id === salesOrderStudioComponentIds.payments,
      );
      expect(payment).toMatchObject({
        modes: ["view"],
        permission: "finance.read",
        license: "module:finance",
        preview: "synthetic",
        state: "none",
      });
      const guarded = [...walkStudioNodes(view.standardLayout.nodes)]
        .map(({ node }) => node)
        .filter(
          (node) => node.id === "payments" || node.id === "panel-payments",
        );
      expect(guarded).toHaveLength(2);
      for (const { rule } of guarded) {
        expect(evaluateStudioCondition(rule, {}, view.conditionSources)).toBe(
          false,
        );
        expect(
          evaluateStudioCondition(
            rule,
            { [salesOrderPaymentsAvailableId]: false },
            view.conditionSources,
          ),
        ).toBe(false);
        expect(
          evaluateStudioCondition(
            rule,
            { [salesOrderPaymentsAvailableId]: true },
            view.conditionSources,
          ),
        ).toBe(true);
      }
    },
  );

  it("keeps independent views and shared fields, components and privileges in the coverage catalog", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.02-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.views).toEqual(
      variants.map(({ view, layoutType, sections }) => ({
        viewKey: view.key,
        layoutType,
        modes: ["view"],
        sections,
        defaultSection: "positions",
      })),
    );
    expect(variants.map(({ view }) => view.key)).toEqual([
      "sales.order.quick",
      "sales.order.detail",
    ]);
    const [quick, detail] = variants;
    expect(
      detail.view.fields
        .filter(({ modes }) => modes.includes("view"))
        .map(({ id, binding }) => ({ id, binding })),
    ).toEqual(quick.view.fields.map(({ id, binding }) => ({ id, binding })));
    expect(
      detail.view.complexComponents.filter(({ modes }) =>
        modes.includes("view"),
      ),
    ).toEqual(quick.view.complexComponents);
    expect(coverage.fields.map(({ id }: { id: string }) => id)).toEqual(
      Object.values(salesOrderStudioFieldIds),
    );
    expect(coverage.components.map(({ id }: { id: string }) => id)).toEqual(
      Object.values(salesOrderStudioComponentIds),
    );
    expect(quick.view.fields).toMatchObject(
      coverage.fields.map(
        ({ id, binding }: { id: string; binding: string }) => ({
          id,
          binding,
          modes: ["view"],
          readOnlyIn: ["view"],
          readPermission: "sales.read",
          writePermission: null,
        }),
      ),
    );
    expect(coverage.components).toMatchObject(
      quick.view.complexComponents.map(
        ({ id, permission, license, dataNeeds, modes, preview }) => ({
          id,
          permission,
          ...(license ? { license } : {}),
          dataNeeds,
          modes,
          preview,
        }),
      ),
    );
    expect(coverage.condition).toEqual({
      id: salesOrderPaymentsAvailableId,
      type: "boolean",
    });
  });
});

describe("AP08.04 Sales order draft Studio registry", () => {
  const view = salesOrderDetailStudioView;
  const draftFields = Object.values(salesOrderDraftStudioFieldIds);
  const draftComponents = [
    salesOrderDraftAddressEditorId,
    salesOrderDraftLineEditorId,
  ];

  it("reuses the order detail identity and renders both write modes from an Overview-first standard", () => {
    expect(view.key).toBe("sales.order.detail");
    for (const locale of ["de", "en"] as const) {
      const draft = salesOrderDraftStandardLayout(locale);
      expect(validateStudioLayout(view, draft, "publish").ok).toBe(true);
      const defaultSection = [...walkStudioNodes(draft.nodes)]
        .map(({ node }) => node)
        .find((node) => node.kind === "navItem" && node.isDefault);
      expect(defaultSection).toMatchObject({
        id: "overview",
        title: locale === "de" ? "Übersicht" : "Overview",
      });
      expect(canUseSalesOrderDraftStudioLayout(draft, "create")).toBe(true);
      expect(canUseSalesOrderDraftStudioLayout(draft, "edit")).toBe(true);
    }
    expect(
      view.fields.filter(({ id }) =>
        draftFields.some((fieldId) => fieldId === id),
      ),
    ).toEqual(
      expect.arrayContaining(
        draftFields.map((id) =>
          expect.objectContaining({ id, writePermission: "sales.write" }),
        ),
      ),
    );
    for (const id of draftComponents) {
      expect(
        view.complexComponents.find((component) => component.id === id),
      ).toMatchObject({
        modes: ["create", "edit"],
        views: [view.key],
        permission: "sales.write",
        state: "shared",
        preview: "synthetic",
      });
      expect(
        salesOrderQuickStudioView.complexComponents.some(
          (component) => component.id === id,
        ),
      ).toBe(false);
    }
    expect(
      salesOrderQuickStudioView.fields.find(
        ({ id }) => id === salesOrderDraftStudioFieldIds.currency,
      ),
    ).toMatchObject({ modes: ["view"], writePermission: null });
    expect(
      view.fields.find(
        ({ id }) => id === salesOrderDraftStudioFieldIds.currency,
      ),
    ).toMatchObject({
      modes: ["view", "create", "edit"],
      readOnlyIn: ["view"],
    });
  });

  it("keeps historical read layouts compatible and requires the native standard for an incomplete or conditional draft layout", () => {
    const historical: StudioLayout = {
      schemaVersion: 2,
      layoutType: "form",
      nodes: [
        {
          id: "saved-currency",
          kind: "field",
          fieldId: salesOrderStudioFieldIds.currency,
          span: 6,
        },
      ],
    };
    expect(validateStudioLayout(view, historical, "publish").ok).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(historical, "edit")).toBe(false);

    const missingLines = salesOrderDraftStandardLayout("en");
    const positions = [...walkStudioNodes(missingLines.nodes)].find(
      ({ node }) => node.id === "positions",
    )?.node;
    if (positions?.kind !== "navItem") throw new Error("Missing positions");
    positions.children = positions.children.filter(
      (node) =>
        node.kind !== "registered" ||
        node.componentId !== salesOrderDraftLineEditorId,
    );
    expect(validateStudioLayout(view, missingLines, "publish").ok).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(missingLines, "create")).toBe(
      false,
    );

    const conditionalAddress = salesOrderDraftStandardLayout("en");
    const address = [...walkStudioNodes(conditionalAddress.nodes)].find(
      ({ node }) =>
        node.kind === "registered" &&
        node.componentId === salesOrderDraftAddressEditorId,
    );
    const addressContainer = address?.ancestors.at(-1);
    if (!addressContainer) throw new Error("Missing address container");
    addressContainer.rule = {
      op: "eq",
      sourceId: salesOrderPaymentsAvailableId,
      value: true,
    };
    expect(canUseSalesOrderDraftStudioLayout(conditionalAddress, "edit")).toBe(
      false,
    );

    const createOnly = salesOrderDraftStandardLayout("en");
    const customer = [...walkStudioNodes(createOnly.nodes)].find(
      ({ node }) =>
        node.kind === "field" &&
        node.fieldId === salesOrderDraftStudioFieldIds.customerId,
    )?.node;
    if (customer?.kind !== "field") throw new Error("Missing customer field");
    customer.visibility = "create";
    expect(canUseSalesOrderDraftStudioLayout(createOnly, "create")).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(createOnly, "edit")).toBe(false);
  });

  it("lets existing personal Orders filters address draft status through the owning query", () => {
    expect(salesOrderListTable.viewKey).toBe("sales.order.list");
    expect(salesOrderListTable.filters).toContainEqual(
      expect.objectContaining({
        id: "orderStatus",
        queryKey: "orderStatus",
        operators: ["equals"],
        values: expect.arrayContaining(["draft"]),
      }),
    );
  });

  it("records the required fields and protected components under the established detail view", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.04-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.viewKey).toBe(view.key);
    expect(coverage.editorModes).toEqual(["create", "edit"]);
    expect(coverage.fields.map(({ id }: { id: string }) => id)).toEqual(
      draftFields,
    );
    expect(coverage.components.map(({ id }: { id: string }) => id)).toEqual(
      draftComponents,
    );
    expect(coverage.permissions).toMatchObject({
      read: "sales.read",
      write: "sales.write",
    });
  });
});
