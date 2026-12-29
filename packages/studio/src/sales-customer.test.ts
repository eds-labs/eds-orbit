import { describe, expect, it } from "vitest";
import {
  validateStudioLayout,
  walkStudioNodes,
  type StudioNode,
} from "./layout.ts";
import {
  customerDetailStandardLayout,
  customerDetailStudioView,
  customerListColumns,
  customerListTable,
  customerQuickStandardLayout,
  customerQuickStudioView,
  customerStudioComponentIds,
  customerStudioFieldIds,
} from "./sales-customer.ts";
import {
  migrateLegacyStudioTableLayout,
  validateStudioTableLayout,
} from "./table.ts";

function fieldsIn(nodes: readonly StudioNode[]): string[] {
  return nodes.flatMap((node) =>
    node.kind === "field"
      ? [node.fieldId]
      : "children" in node
        ? fieldsIn(node.children)
        : [],
  );
}

describe("Sales customer registrations", () => {
  it.each(["de", "en"] as const)(
    "delivers a validated complete pair of %s record layouts",
    (locale) => {
      const quick = customerQuickStandardLayout(locale);
      const detail = customerDetailStandardLayout(locale);
      expect(
        validateStudioLayout(customerQuickStudioView, quick),
      ).toMatchObject({ ok: true });
      expect(
        validateStudioLayout(customerDetailStudioView, detail),
      ).toMatchObject({ ok: true });
      const defined = Object.values(customerStudioFieldIds).sort();
      expect(fieldsIn(quick.nodes).sort()).toEqual(defined);
      expect(fieldsIn(detail.nodes).sort()).toEqual(defined);
    },
  );

  it("keeps the restricted Finance component out of quick edit and writes off identity fields", () => {
    const prohibited = {
      schemaVersion: 2,
      layoutType: "form",
      nodes: [
        {
          id: "finance",
          kind: "registered",
          componentId: customerStudioComponentIds.financeHistory,
          span: 12,
        },
      ],
    };
    expect(validateStudioLayout(customerQuickStudioView, prohibited).ok).toBe(
      false,
    );
    expect(
      customerDetailStudioView.complexComponents.find(
        ({ id }) => id === customerStudioComponentIds.financeHistory,
      )?.permission,
    ).toBe("finance.read");
    expect(
      customerDetailStudioView.fields.find(
        ({ binding }) => binding === "assignedEmployeeUserId",
      )?.writePermission,
    ).toBe("sales.settings");
    expect(
      customerDetailStudioView.fields
        .filter(({ binding }) =>
          [
            "number",
            "sequenceNumber",
            "legacyNumber",
            "name",
            "blocked",
          ].includes(binding),
        )
        .every(({ writePermission }) => writePermission === null),
    ).toBe(true);
  });

  it("offers Sales totals in both Documents layouts and accepts earlier publications", () => {
    for (const [view, standard] of [
      [customerQuickStudioView, customerQuickStandardLayout],
      [customerDetailStudioView, customerDetailStandardLayout],
    ] as const) {
      expect(
        view.complexComponents.find(
          ({ id }) => id === customerStudioComponentIds.salesMetrics,
        ),
      ).toMatchObject({
        permission: "sales.read",
        preview: "synthetic",
      });
      const legacy = standard("en");
      const placements = [...walkStudioNodes(legacy.nodes)];
      const metrics = placements.find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === customerStudioComponentIds.salesMetrics,
      );
      const history = placements.find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === customerStudioComponentIds.salesHistory,
      );
      const parent = metrics?.ancestors.at(-1);
      expect(parent).toBe(history?.ancestors.at(-1));
      if (!metrics || !parent || !("children" in parent))
        throw new Error("Missing Documents placement");
      parent.children = parent.children.filter(
        ({ id }) => id !== metrics.node.id,
      );
      expect(validateStudioLayout(view, legacy)).toMatchObject({ ok: true });
    }
  });

  it("registers protected Commerce context in both standard layouts without invalidating earlier publications", () => {
    for (const [view, standard] of [
      [customerQuickStudioView, customerQuickStandardLayout],
      [customerDetailStudioView, customerDetailStandardLayout],
    ] as const) {
      expect(
        view.complexComponents.find(({ id }) => id === customerStudioComponentIds.commerce),
      ).toMatchObject({
        permission: "commerce.read",
        license: "commerce",
        preview: "synthetic",
      });
      const legacy = standard("en");
      const section = [...walkStudioNodes(legacy.nodes)].find(({ node }) => node.id === "commerce");
      expect(section?.node).toMatchObject({ title: "E-commerce" });
      const parent = section?.ancestors.at(-1);
      if (!section || !parent || !("children" in parent))
        throw new Error("Missing Commerce placement");
      parent.children = parent.children.filter(({ id }) => id !== section.node.id);
      expect(validateStudioLayout(view, legacy)).toMatchObject({ ok: true });
    }
  });

  it("uses the native list order, visibility, width and sort as legacy preferences", () => {
    expect(customerListTable.legacyPreferenceId).toBe("sales.customers");
    expect(customerListTable.sorts.map(({ queryKey }) => queryKey)).toEqual(
      customerListColumns,
    );
    expect(
      validateStudioTableLayout(
        customerListTable,
        customerListTable.standardLayout,
      ),
    ).toMatchObject({ ok: true });
    const configured = migrateLegacyStudioTableLayout(customerListTable, {
      columns: [
        { id: "territoryName", visible: true, width: 256 },
        { id: "name", visible: false, width: 190 },
        { id: "active", visible: false, width: 97 },
      ],
      sort: { id: "territoryName", direction: "desc" },
    });
    expect(configured?.columns.slice(0, 3)).toEqual([
      { id: "territoryName", visible: true, width: 256 },
      { id: "name", visible: true, width: 190 },
      { id: "active", visible: false, width: 97 },
    ]);
    expect(configured?.sorting).toEqual([
      { id: "territoryName", direction: "desc" },
    ]);
  });
});
