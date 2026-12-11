import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateStudioCondition,
  migrateStudioLayout,
  validateStudioLayout,
  walkStudioNodes,
} from "./layout.ts";
import {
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
  },
  {
    view: salesOrderDetailStudioView,
    standard: salesOrderDetailStandardLayout,
    layoutType: "tree",
    sectionKind: "navItem",
    sections: ["overview", "positions", "documents", "payments"],
  },
] as const;

describe("AP08.02 Sales order Studio registry", () => {
  it.each(variants)(
    "validates $view.key with localized standard navigation",
    ({ view, standard, layoutType, sectionKind, sections }) => {
      expect(view.standardLayout).toEqual(standard("en"));
      expect(view.modes).toEqual(["view"]);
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
        modes: view.modes,
        sections,
        defaultSection: "positions",
      })),
    );
    expect(variants.map(({ view }) => view.key)).toEqual([
      "sales.order.quick",
      "sales.order.detail",
    ]);
    const [quick, detail] = variants;
    expect(quick.view.fields).toEqual(detail.view.fields);
    expect(quick.view.complexComponents).toEqual(detail.view.complexComponents);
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
