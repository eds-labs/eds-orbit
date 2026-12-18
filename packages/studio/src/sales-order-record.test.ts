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
  hasSalesOrderAdvancePlacement,
  hasSalesOrderProcessStatusPlacement,
  salesOrderFulfillmentPlacement,
  hasSalesOrderReservationPlacement,
  hasSalesOrderReplacementPlacement,
  hasSalesOrderDocumentFlowPlacement,
  hasSalesOrderRevisionHistoryPlacement,
  hasSalesOrderServiceProofPlacement,
  salesOrderDraftAddressEditorId,
  salesOrderDraftCommercialTermsId,
  salesOrderDraftLineEditorId,
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
  salesOrderDraftTotalsId,
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderPaymentsAvailableId,
  salesOrderQuickDraftStandardLayout,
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
    sections: [
      "positions",
      "documents",
      "deliveryShipping",
      "overview",
      "payments",
    ],
    modes: ["view", "edit"],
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
        expect(navigation.map(({ id }) => id)).toEqual([
          ...sections,
          "revisionHistory",
          "reservations",
          "fulfillmentReferences",
          "serviceProofs",
          "milestoneBilling",
          "documentFlow",
          "documentFlowSources",
          "advance",
          "processStatus",
        ]);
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

  it("places the compact order context directly before the position table in the full read workspace", () => {
    const componentId = salesOrderStudioComponentIds.workspaceSummary;
    expect(
      salesOrderDetailStudioView.complexComponents.find(
        ({ id }) => id === componentId,
      ),
    ).toMatchObject({
      views: [salesOrderDetailStudioView.key],
      modes: ["view"],
      permission: "sales.read",
      preview: "synthetic",
      state: "none",
    });
    expect(
      salesOrderQuickStudioView.complexComponents.some(
        ({ id }) => id === componentId,
      ),
    ).toBe(false);

    for (const locale of ["de", "en"] as const) {
      const layout = salesOrderDetailStandardLayout(locale);
      const placements = [...walkStudioNodes(layout.nodes)];
      const summary = placements.find(
        ({ node }) =>
          node.kind === "registered" && node.componentId === componentId,
      );
      expect(summary?.ancestors.some(({ id }) => id === "positions")).toBe(
        true,
      );
      const positions = placements.find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === salesOrderStudioComponentIds.positions,
      );
      expect(summary?.node.id).toBe("panel-workspaceSummary");
      expect(positions?.node.id).toBe("panel-positions");
      expect(summary && positions && placements.indexOf(summary) + 1).toBe(
        positions && placements.indexOf(positions),
      );
      expect(
        placements
          .find(({ node }) => node.id === "panel-overview")
          ?.ancestors.some(({ id }) => id === "overview"),
      ).toBe(true);
    }
  });

  it("adds a read-only delivery tab without altering saved quick layouts or the draft", () => {
    const componentId = salesOrderStudioComponentIds.deliveryShipping;
    const view = salesOrderQuickStudioView;
    expect(
      view.complexComponents.find(({ id }) => id === componentId),
    ).toMatchObject({
      views: [view.key],
      modes: ["view"],
      permission: "sales.read",
      preview: "synthetic",
      state: "none",
      dataNeeds: ["sales.order.documents", "sales.order.shippingStatus"],
    });
    expect(salesOrderDetailStudioView.complexComponents).not.toContainEqual(
      expect.objectContaining({ id: componentId }),
    );

    for (const locale of ["de", "en"] as const) {
      const current = salesOrderQuickStandardLayout(locale);
      const legacy = structuredClone(current);
      const tabs = legacy.nodes[0];
      if (tabs?.kind !== "tabs") throw new Error("Missing order quick tabs");
      expect(
        tabs.children.find(({ id }) => id === "deliveryShipping"),
      ).toMatchObject({
        title: locale === "de" ? "Lieferung / Versand" : "Delivery / shipping",
        children: [
          {
            children: [{ kind: "registered", componentId }],
          },
        ],
      });
      tabs.children = tabs.children.filter(
        ({ id }) => id !== "deliveryShipping",
      );
      expect(validateStudioLayout(view, legacy, "publish").ok).toBe(true);
      expect(migrateStudioLayout(view, legacy)).toMatchObject({
        ok: true,
        layout: legacy,
      });
      expect(
        [
          ...walkStudioNodes(salesOrderQuickDraftStandardLayout(locale).nodes),
        ].some(
          ({ node }) =>
            node.kind === "registered" && node.componentId === componentId,
        ),
      ).toBe(false);
    }
  });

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
    "registers read-only replacement claims in Documents with a native fallback for $view.key",
    ({ view }) => {
      expect(
        view.complexComponents.find(
          ({ id }) => id === salesOrderStudioComponentIds.replacements,
        ),
      ).toMatchObject({
        modes: ["view"],
        permission: "sales.read",
        preview: "synthetic",
        state: "none",
        dataNeeds: ["sales.order.replacements"],
      });
      const legacy = structuredClone(view.standardLayout);
      expect(hasSalesOrderReplacementPlacement(legacy)).toBe(true);
      for (const { node } of walkStudioNodes(legacy.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            ({ id }) => id !== "panel-replacements",
          );
      }
      expect(hasSalesOrderReplacementPlacement(legacy)).toBe(false);
      expect(validateStudioLayout(view, legacy, "publish").ok).toBe(true);
    },
  );

  it.each(variants)(
    "registers Sales-only service proof readout and recognizes the native fallback for $view.key",
    ({ view }) => {
      expect(
        view.complexComponents.find(
          ({ id }) => id === salesOrderStudioComponentIds.serviceProofs,
        ),
      ).toMatchObject({
        modes: ["view"],
        permission: "sales.read",
        preview: "synthetic",
        state: "none",
      });
      const legacy = structuredClone(view.standardLayout);
      expect(hasSalesOrderServiceProofPlacement(legacy)).toBe(true);
      for (const { node } of walkStudioNodes(legacy.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            ({ id }) => id !== "serviceProofs",
          );
      }
      expect(hasSalesOrderServiceProofPlacement(legacy)).toBe(false);
      expect(validateStudioLayout(view, legacy, "publish").ok).toBe(true);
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
        sections: sections.filter((section) => section !== "deliveryShipping"),
        defaultSection: "positions",
      })),
    );
    expect(variants.map(({ view }) => view.key)).toEqual([
      "sales.order.quick",
      "sales.order.detail",
    ]);
    const [quick, detail] = variants;
    const quickReadFields = quick.view.fields.filter(({ modes }) =>
      modes.includes("view"),
    );
    const sharedReadComponents = quick.view.complexComponents.filter(
      ({ modes, views }) =>
        modes.includes("view") &&
        views.includes(salesOrderDetailStudioView.key),
    );
    expect(
      detail.view.fields
        .filter(({ modes }) => modes.includes("view"))
        .map(({ id, binding }) => ({ id, binding })),
    ).toEqual(quickReadFields.map(({ id, binding }) => ({ id, binding })));
    expect(
      detail.view.complexComponents.filter(
        ({ modes, id }) =>
          modes.includes("view") &&
          id !== salesOrderStudioComponentIds.workspaceSummary,
      ),
    ).toEqual(sharedReadComponents);
    // AP08.09 separately records the optional release fields introduced in
    // version 2. Keep the original coverage catalog tied to version 1 fields.
    const originalReadFields = quickReadFields.filter(
      ({ introducedIn }) => introducedIn === 1,
    );
    expect(coverage.fields.map(({ id }: { id: string }) => id)).toEqual(
      originalReadFields.map(({ id }) => id),
    );
    const originalReadComponents = sharedReadComponents.filter(
      ({ id }) =>
        id !== salesOrderStudioComponentIds.revisionHistory &&
        id !== salesOrderStudioComponentIds.reservations &&
        id !== salesOrderStudioComponentIds.fulfillmentReferences &&
        id !== salesOrderStudioComponentIds.serviceProofs &&
        id !== salesOrderStudioComponentIds.milestoneBilling &&
        id !== salesOrderStudioComponentIds.replacements &&
        id !== salesOrderStudioComponentIds.documentFlow &&
        id !== salesOrderStudioComponentIds.documentFlowSources &&
        id !== salesOrderStudioComponentIds.advance &&
        id !== salesOrderStudioComponentIds.processStatus,
    );
    expect(coverage.components.map(({ id }: { id: string }) => id)).toEqual(
      originalReadComponents.map(({ id }) => id),
    );
    expect(originalReadFields).toMatchObject(
      coverage.fields.map(
        ({ id, binding }: { id: string; binding: string }) => ({
          id,
          binding,
          readOnlyIn: ["view"],
          readPermission: "sales.read",
        }),
      ),
    );
    expect(coverage.components).toMatchObject(
      originalReadComponents.map(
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

describe("AP08-UX.13 Sales order commercial terms", () => {
  it.each([
    [salesOrderDetailStudioView, salesOrderDraftStandardLayout, ["create", "edit"]],
    [salesOrderQuickStudioView, salesOrderQuickDraftStandardLayout, ["edit"]],
  ] as const)("registers optional native terms without invalidating existing layouts for $0.key", (view, standard, modes) => {
    const terms = view.complexComponents.find(({ id }) => id === salesOrderDraftCommercialTermsId);
    expect(terms).toMatchObject({
      permission: "sales.write", modes, views: [view.key], preview: "synthetic", state: "shared",
    });
    const layout = standard("en");
    expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
    const placement = [...walkStudioNodes(layout.nodes)].find(({ node }) =>
      node.kind === "registered" && node.componentId === salesOrderDraftCommercialTermsId,
    );
    expect(placement?.node.id).toBe("panel-draft-commercial-terms");
    for (const { node } of walkStudioNodes(layout.nodes)) {
      if ("children" in node)
        node.children = node.children.filter(({ id }) => id !== placement?.node.id);
    }
    expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(layout, "edit")).toBe(true);
    expect(terms?.modes).not.toContain("view");
  });
});

describe("AP08-UX.14 fast order entry in Studio", () => {
  it.each([
    { view: salesOrderDetailStudioView, standard: salesOrderDraftStandardLayout, modes: ["create", "edit"] },
    { view: salesOrderQuickStudioView, standard: salesOrderQuickDraftStandardLayout, modes: ["edit"] },
  ] as const)("reuses the existing draft line placement in $view.key", ({ view, standard, modes }) => {
    expect(view.complexComponents.find(({ id }) => id === salesOrderDraftLineEditorId))
      .toMatchObject({
        permission: "sales.write",
        modes,
        views: [view.key],
        preview: "synthetic",
        dataNeeds: ["sales.order.draft.lines"],
      });
    for (const locale of ["de", "en"] as const) {
      const published = standard(locale);
      const placements = [...walkStudioNodes(published.nodes)].filter(({ node }) =>
        node.kind === "registered" && node.componentId === salesOrderDraftLineEditorId,
      );
      expect(placements).toHaveLength(1);
      expect(validateStudioLayout(view, published, "publish").ok).toBe(true);
      for (const mode of modes)
        expect(canUseSalesOrderDraftStudioLayout(published, mode)).toBe(true);
    }
  });
});

describe("AP08.04 Sales order draft Studio registry", () => {
  const view = salesOrderDetailStudioView;
  const draftFields = Object.values(salesOrderDraftStudioFieldIds);
  const draftComponents = [
    salesOrderDraftAddressEditorId,
    salesOrderDraftLineEditorId,
  ];

  it("reuses the order detail identity and renders both write modes in the integrated form", () => {
    expect(view.key).toBe("sales.order.detail");
    for (const locale of ["de", "en"] as const) {
      const draft = salesOrderDraftStandardLayout(locale);
      expect(validateStudioLayout(view, draft, "publish").ok).toBe(true);
      expect(draft.layoutType).toBe("form");
      expect(
        [...walkStudioNodes(draft.nodes)].some(
          ({ node }) => node.kind === "navItem",
        ),
      ).toBe(false);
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
    }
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
    missingLines.nodes = missingLines.nodes.filter(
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

describe("AP08.06 Sales Order quick draft Studio registry", () => {
  const view = salesOrderQuickStudioView;
  const detail = salesOrderDetailStudioView;
  const fields = Object.values(salesOrderDraftStudioFieldIds);
  const components = [
    salesOrderDraftAddressEditorId,
    salesOrderDraftLineEditorId,
    salesOrderDraftTotalsId,
  ];

  it("uses localized tabs for both presentations and admits editing only for the existing order Quick view", () => {
    expect(view.key).toBe("sales.order.quick");
    expect(view.modes).toEqual(["view", "edit"]);
    expect(view.previewContexts.map(({ mode }) => mode)).toEqual([
      "view",
      "view",
      "edit",
    ]);
    for (const locale of ["de", "en"] as const) {
      const layout = salesOrderQuickDraftStandardLayout(locale);
      expect(layout.layoutType).toBe("tabs");
      expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      const defaultTab = [...walkStudioNodes(layout.nodes)]
        .map(({ node }) => node)
        .find((node) => node.kind === "tab" && node.isDefault);
      expect(defaultTab).toMatchObject({
        id: "positions",
        title: locale === "de" ? "Positionen" : "Line items",
      });
      expect(canUseSalesOrderDraftStudioLayout(layout, "edit")).toBe(true);
    }
    for (const id of fields) {
      const quickField = view.fields.find((field) => field.id === id);
      const detailField = detail.fields.find((field) => field.id === id);
      expect(quickField).toMatchObject({
        binding: detailField?.binding,
        modes: detailField?.modes.filter((mode) => mode !== "create"),
        readPermission: "sales.read",
        writePermission: "sales.write",
      });
    }
    for (const id of components) {
      expect(
        detail.complexComponents.find((component) => component.id === id),
      ).toMatchObject({
        modes: ["create", "edit"],
        views: [detail.key],
        permission: "sales.write",
      });
      expect(
        view.complexComponents.find((component) => component.id === id),
      ).toMatchObject({
        modes: ["edit"],
        views: [view.key],
        permission: "sales.write",
        preview: "synthetic",
      });
    }
    const creationOnly = salesOrderQuickDraftStandardLayout("en");
    const customer = [...walkStudioNodes(creationOnly.nodes)].find(
      ({ node }) =>
        node.kind === "field" &&
        node.fieldId === salesOrderDraftStudioFieldIds.customerId,
    )?.node;
    if (customer?.kind !== "field") throw new Error("Missing customer field");
    customer.visibility = "create";
    expect(validateStudioLayout(view, creationOnly, "publish").ok).toBe(false);
  });

  it("keeps earlier Quick publications valid and requires the native standard for hidden required controls", () => {
    const historical = salesOrderQuickStandardLayout("en");
    for (const { node } of walkStudioNodes(historical.nodes)) {
      if (!("children" in node)) continue;
      node.children = node.children.filter(
        (child) =>
          (child.kind !== "field" ||
            child.fieldId !== salesOrderDraftStudioFieldIds.customerId) &&
          (child.kind !== "registered" ||
            !components.some((id) => id === child.componentId)),
      );
    }
    expect(validateStudioLayout(view, historical, "publish").ok).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(historical, "edit")).toBe(false);

    const hidden = salesOrderQuickDraftStandardLayout("en");
    const positions = [...walkStudioNodes(hidden.nodes)].find(
      ({ node }) => node.id === "positions",
    )?.node;
    if (positions?.kind !== "tab") throw new Error("Missing positions tab");
    positions.rule = {
      op: "eq",
      sourceId: salesOrderPaymentsAvailableId,
      value: true,
    };
    expect(validateStudioLayout(view, hidden, "publish").ok).toBe(true);
    expect(canUseSalesOrderDraftStudioLayout(hidden, "edit")).toBe(false);
  });

  it("records the inherited field and component IDs and the permissions for native context actions", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.06-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.views).toEqual(
      expect.arrayContaining(
        [
          { viewKey: view.key, modes: view.modes },
          { viewKey: detail.key, modes: detail.modes },
        ].map((orderView) => expect.objectContaining(orderView)),
      ),
    );
    expect(coverage.sharedFields.map(({ id }: { id: string }) => id)).toEqual(
      fields,
    );
    expect(
      coverage.sharedComponents.map(({ id }: { id: string }) => id),
    ).toEqual(components);
    expect(coverage.contextualCreation).toMatchObject({
      customer: { requiredPermissions: ["sales.write", "crm.write"] },
      article: { requiredPermissions: ["inventory.write"] },
    });
  });
});

describe("AP08.10 Sales order revision history Studio registry", () => {
  it.each(variants)(
    "delivers a component in $view.key without granting write capability",
    ({ view }) => {
      expect(view.complexComponents).toContainEqual(
        expect.objectContaining({
          id: salesOrderStudioComponentIds.revisionHistory,
          modes: ["view"],
          permission: "sales.read",
          preview: "synthetic",
          state: "none",
          dataNeeds: ["sales.order.revisions"],
        }),
      );
      expect(hasSalesOrderRevisionHistoryPlacement(view.standardLayout)).toBe(
        true,
      );
      const conditional = structuredClone(view.standardLayout);
      const entry = [...walkStudioNodes(conditional.nodes)].find(
        ({ node }) => node.id === "revisionHistory",
      );
      if (!entry) throw new Error("Missing order history layout section");
      entry.node.rule = {
        op: "eq",
        sourceId: salesOrderPaymentsAvailableId,
        value: true,
      };
      expect(validateStudioLayout(view, conditional, "publish").ok).toBe(true);
      expect(hasSalesOrderRevisionHistoryPlacement(conditional)).toBe(false);

      const legacy: StudioLayout = {
        schemaVersion: 2,
        layoutType: "form",
        nodes: [
          {
            id: "saved-order-number",
            kind: "field",
            fieldId: salesOrderStudioFieldIds.orderNumber,
            span: 6,
          },
        ],
      };
      expect(validateStudioLayout(view, legacy, "publish").ok).toBe(true);
      expect(hasSalesOrderRevisionHistoryPlacement(legacy)).toBe(false);
    },
  );

  it("keeps history and amendment controls out of the existing draft layouts", () => {
    expect(
      hasSalesOrderRevisionHistoryPlacement(
        salesOrderDraftStandardLayout("en"),
      ),
    ).toBe(false);
    expect(
      hasSalesOrderRevisionHistoryPlacement(
        salesOrderQuickDraftStandardLayout("en"),
      ),
    ).toBe(false);

    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.10-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(
      coverage.views.map(({ viewKey }: { viewKey: string }) => viewKey),
    ).toEqual([salesOrderDetailStudioView.key, salesOrderQuickStudioView.key]);
    expect(coverage.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: salesOrderStudioComponentIds.revisionHistory,
          status: "native",
          permission: "sales.read",
        }),
        ...["orderRevisionPreview", "orderRevisionApproval"].map((id) =>
          expect.objectContaining({
            id,
            status: "protected",
            permission: "sales.write",
          }),
        ),
      ]),
    );
  });
});

describe("AP08.11 Sales order Reservations Studio registry", () => {
  it.each(variants)(
    "registers stock disclosure separately from protected booking in $view.key",
    ({ view }) => {
      expect(view.complexComponents).toContainEqual(
        expect.objectContaining({
          id: salesOrderStudioComponentIds.reservations,
          modes: ["view"],
          permission: "inventory.read",
          license: "module:inventory",
          preview: "synthetic",
          state: "none",
          dataNeeds: ["sales.order.reservations"],
        }),
      );
      expect(hasSalesOrderReservationPlacement(view.standardLayout)).toBe(true);
      const conditional = structuredClone(view.standardLayout);
      const section = [...walkStudioNodes(conditional.nodes)].find(
        ({ node }) => node.id === "reservations",
      );
      if (!section) throw new Error("Missing Reservations layout section");
      section.node.rule = {
        op: "eq",
        sourceId: salesOrderPaymentsAvailableId,
        value: true,
      };
      expect(validateStudioLayout(view, conditional, "publish").ok).toBe(true);
      expect(hasSalesOrderReservationPlacement(conditional)).toBe(false);

      const historic: StudioLayout = {
        schemaVersion: 2,
        layoutType: "form",
        nodes: [
          {
            id: "order-number",
            kind: "field",
            fieldId: salesOrderStudioFieldIds.orderNumber,
            span: 6,
          },
        ],
      };
      expect(validateStudioLayout(view, historic, "publish").ok).toBe(true);
      expect(hasSalesOrderReservationPlacement(historic)).toBe(false);
    },
  );

  it("keeps reservation controls outside the draft and layout registries", () => {
    for (const draft of [
      salesOrderDraftStandardLayout("en"),
      salesOrderQuickDraftStandardLayout("en"),
    ]) {
      expect(hasSalesOrderReservationPlacement(draft)).toBe(false);
    }
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.11-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: salesOrderStudioComponentIds.reservations,
          status: "native",
          requiredPermissions: ["sales.read", "inventory.read"],
        }),
        expect.objectContaining({
          id: "orderReservationBooking",
          status: "protected",
          requiredPermissions: ["sales.write", "inventory.write"],
        }),
      ]),
    );
    for (const { view } of variants) {
      expect(
        view.complexComponents.some(
          ({ id }) => id === "orderReservationBooking",
        ),
      ).toBe(false);
    }
  });
});

describe("AP08.15 promised delivery date", () => {
  it.each([
    {
      view: salesOrderDetailStudioView,
      layout: salesOrderDraftStandardLayout("en"),
      mode: "create",
    },
    {
      view: salesOrderQuickStudioView,
      layout: salesOrderQuickDraftStandardLayout("en"),
      mode: "edit",
    },
  ] as const)(
    "registers the optional promised day and preserves earlier $mode layouts",
    ({ view, layout, mode }) => {
      const id = salesOrderStudioFieldIds.promisedDeliveryOn;
      expect(view.fields.find((field) => field.id === id)).toMatchObject({
        binding: "promisedDeliveryOn",
        readPermission: "sales.read",
        writePermission: "sales.write",
        readOnlyIn: ["view"],
        requiredIn: [],
      });
      const placement = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) => node.kind === "field" && node.fieldId === id,
      );
      expect(placement).toBeDefined();
      const parent = placement?.ancestors.at(-1);
      if (!parent || !("children" in parent))
        throw new Error("Missing delivery date container");
      parent.children = parent.children.filter(
        (node) => node.id !== placement?.node.id,
      );
      expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      expect(canUseSalesOrderDraftStudioLayout(layout, mode)).toBe(true);
    },
  );
});

describe("AP08.16 purchasing and dropshipping reference layouts", () => {
  it.each(variants)(
    "registers a read-only native disclosure for $view.key",
    ({ view }) => {
      expect(view.complexComponents).toContainEqual(
        expect.objectContaining({
          id: salesOrderStudioComponentIds.fulfillmentReferences,
          modes: ["view"],
          permission: "sales.read",
          state: "none",
          properties: {},
          preview: "synthetic",
          dataNeeds: ["sales.order.fulfillmentReferences"],
        }),
      );
      expect(salesOrderFulfillmentPlacement(view.standardLayout)).toBeDefined();
      const layout = structuredClone(view.standardLayout);
      const section = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) => node.id === "fulfillmentReferences",
      );
      if (!section) throw new Error("Missing fulfillment references section");
      section.node.rule = {
        op: "eq",
        sourceId: salesOrderPaymentsAvailableId,
        value: true,
      };
      expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      expect(salesOrderFulfillmentPlacement(layout)).toBeUndefined();
      expect(salesOrderFulfillmentPlacement(layout, () => true)).toBeDefined();
      expect(
        view.complexComponents.map(({ category }) => category),
      ).not.toContain("action");
    },
  );

  it("keeps the reference display outside the draft layouts", () => {
    expect(
      salesOrderFulfillmentPlacement(salesOrderDraftStandardLayout("en")),
    ).toBeUndefined();
    expect(
      salesOrderFulfillmentPlacement(salesOrderQuickDraftStandardLayout("en")),
    ).toBeUndefined();
  });
});

describe("AP08.30 document flow and source list layouts", () => {
  const sections = ["documentFlow", "documentFlowSources"] as const;

  it.each(variants)(
    "offers two native read components and preserves publications in $view.key",
    ({ view }) => {
      const earlier = structuredClone(view.standardLayout);
      for (const { node } of walkStudioNodes(earlier.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            ({ id }) => !sections.some((section) => section === id),
          );
      }
      expect(validateStudioLayout(view, earlier, "publish").ok).toBe(true);
      for (const section of sections) {
        expect(view.complexComponents).toContainEqual(
          expect.objectContaining({
            id: salesOrderStudioComponentIds[section],
            modes: ["view"],
            views: ["sales.order.quick", "sales.order.detail"],
            permission: "sales.read",
            state: "none",
            preview: "synthetic",
            properties: {},
            dataNeeds: ["sales.order.documentFlow"],
          }),
        );
        expect(
          hasSalesOrderDocumentFlowPlacement(view.standardLayout, section),
        ).toBe(true);
        expect(hasSalesOrderDocumentFlowPlacement(earlier, section)).toBe(
          false,
        );
        expect(
          hasSalesOrderDocumentFlowPlacement(
            view.standardLayout,
            section,
            () => false,
          ),
        ).toBe(false);
        expect(
          hasSalesOrderDocumentFlowPlacement(
            salesOrderDraftStandardLayout("en"),
            section,
          ),
        ).toBe(false);
        expect(
          hasSalesOrderDocumentFlowPlacement(
            salesOrderQuickDraftStandardLayout("en"),
            section,
          ),
        ).toBe(false);
      }
      const edited: StudioLayout = {
        schemaVersion: 2,
        layoutType: "form",
        nodes: sections.toReversed().map((section) => ({
          id: `custom-${section}`,
          kind: "registered",
          componentId: salesOrderStudioComponentIds[section],
          span: 12,
        })),
      };
      expect(validateStudioLayout(view, edited, "publish").ok).toBe(true);
      expect(edited.nodes.map(({ id }) => id)).toEqual([
        "custom-documentFlowSources",
        "custom-documentFlow",
      ]);
      for (const section of sections)
        expect(hasSalesOrderDocumentFlowPlacement(edited, section)).toBe(true);
    },
  );

  it("covers both components and the source authorization boundary", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.30-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    for (const { view } of variants)
      expect(coverage.views).toContainEqual(
        expect.objectContaining({
          viewKey: view.key,
          components: sections.map(
            (section) => salesOrderStudioComponentIds[section],
          ),
        }),
      );
    expect(coverage.bindings).toContainEqual(
      expect.objectContaining({
        id: "finance.payment-source",
        status: "dependency",
        owner: "Finance",
      }),
    );
  });
});

describe("AP08.40 Sales order representative reference", () => {
  const id = salesOrderStudioFieldIds.representativeReference;

  it.each(variants)(
    "offers the optional reference only in View and keeps existing publications valid in $view.key",
    ({ view, standard, sectionKind }) => {
      expect(view.fields.find((field) => field.id === id)).toMatchObject({
        binding: "representativeReference",
        modes: ["view"],
        readOnlyIn: ["view"],
        requiredIn: [],
        readPermission: "representatives.read",
        writePermission: null,
        introducedIn: 4,
      });

      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        const placements = [...walkStudioNodes(layout.nodes)].filter(
          ({ node }) => node.kind === "field" && node.fieldId === id,
        );
        expect(placements).toHaveLength(1);
        expect(placements[0]?.ancestors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: "overview", kind: sectionKind }),
          ]),
        );
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
      }

      const legacy: StudioLayout = {
        schemaVersion: 1,
        nodes: [
          {
            id: "order-number",
            kind: "field",
            fieldId: salesOrderStudioFieldIds.orderNumber,
            span: 6,
          },
        ],
      };
      expect(validateStudioLayout(view, legacy, "publish").ok).toBe(true);
      expect(migrateStudioLayout(view, legacy)).toMatchObject({
        ok: true,
        layout: { schemaVersion: 2, layoutType: "form", nodes: legacy.nodes },
      });
    },
  );

  it("does not place the reference in either draft standard", () => {
    for (const layout of [
      salesOrderDraftStandardLayout("en"),
      salesOrderQuickDraftStandardLayout("en"),
    ]) {
      expect(
        [...walkStudioNodes(layout.nodes)].some(
          ({ node }) => node.kind === "field" && node.fieldId === id,
        ),
      ).toBe(false);
    }
  });
});

describe("AP08.23 Sales order advance component", () => {
  const componentId = salesOrderStudioComponentIds.advance;

  it.each(variants)(
    "offers the native read panel and preserves older publications in $view.key",
    ({ view, standard, sectionKind }) => {
      expect(
        view.complexComponents.find(({ id }) => id === componentId),
      ).toMatchObject({
        views: ["sales.order.quick", "sales.order.detail"],
        modes: ["view"],
        preview: "synthetic",
        permission: "sales.read",
        dataNeeds: ["sales.order.orderAdvance"],
        state: "none",
      });
      for (const locale of ["de", "en"] as const) {
        const layout = standard(locale);
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
        expect(hasSalesOrderAdvancePlacement(layout)).toBe(true);
        expect(
          hasSalesOrderAdvancePlacement(
            layout,
            (node) => node.id !== "advance",
          ),
        ).toBe(false);
        const placements = [...walkStudioNodes(layout.nodes)].filter(
          ({ node }) =>
            node.kind === "registered" && node.componentId === componentId,
        );
        expect(placements).toHaveLength(1);
        expect(placements[0]?.ancestors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: "advance", kind: sectionKind }),
          ]),
        );
      }
      const older = {
        schemaVersion: 1,
        nodes: [
          {
            id: "order-number",
            kind: "field",
            fieldId: salesOrderStudioFieldIds.orderNumber,
            span: 6,
          },
        ],
      } satisfies StudioLayout;
      expect(migrateStudioLayout(view, older)).toMatchObject({ ok: true });
      expect(hasSalesOrderAdvancePlacement(older)).toBe(false);
    },
  );

  it("keeps the native advance panel out of draft views", () => {
    expect(
      hasSalesOrderAdvancePlacement(salesOrderDraftStandardLayout("en")),
    ).toBe(false);
    expect(
      hasSalesOrderAdvancePlacement(salesOrderQuickDraftStandardLayout("en")),
    ).toBe(false);
  });
});

describe("AP08.33 Sales order process status", () => {
  const componentId = salesOrderStudioComponentIds.processStatus;

  it.each(variants)(
    "places the read-only status in $view.key",
    ({ view, standard, sectionKind }) => {
      expect(
        view.complexComponents.find(({ id }) => id === componentId),
      ).toMatchObject({
        permission: "sales.read",
        views: ["sales.order.quick", "sales.order.detail"],
        modes: ["view"],
        preview: "synthetic",
        dataNeeds: [
          "sales.order.processProfile",
          "sales.order.discountApproval",
          "sales.order.deliveryFollowup",
        ],
        state: "none",
      });
      const layout = standard("en");
      expect(hasSalesOrderProcessStatusPlacement(layout)).toBe(true);
      expect(
        hasSalesOrderProcessStatusPlacement(
          layout,
          ({ id }) => id !== "processStatus",
        ),
      ).toBe(false);
      expect([...walkStudioNodes(layout.nodes)]).toContainEqual(
        expect.objectContaining({
          node: expect.objectContaining({ componentId }),
          ancestors: expect.arrayContaining([
            expect.objectContaining({ id: "processStatus", kind: sectionKind }),
          ]),
        }),
      );

      const earlier = structuredClone(layout);
      for (const { node } of walkStudioNodes(earlier.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            ({ id }) => id !== "processStatus",
          );
      }
      expect(validateStudioLayout(view, earlier, "publish").ok).toBe(true);
      expect(hasSalesOrderProcessStatusPlacement(earlier)).toBe(false);

      const write = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) =>
          node.kind === "registered" && node.componentId === componentId,
      )?.node;
      if (write?.kind !== "registered")
        throw new Error("Missing status registration");
      for (const protectedId of [
        "sales.order.process-profile.apply",
        "sales.order.delivery-followup.retry",
        "sales.order.delivery-assistant.book",
      ]) {
        write.componentId = protectedId;
        expect(validateStudioLayout(view, layout, "publish").ok).toBe(false);
      }
    },
  );
});
