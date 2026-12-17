import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  migrateStudioLayout,
  type StudioLayout,
  type StudioView,
  validateStudioLayout,
  walkStudioNodes,
} from "./layout.ts";
import {
  rebaseStudioPersonalForm,
  validateStudioPersonalForm,
} from "./profile-personal.ts";
import {
  salesOrderReferenceKeys,
  salesOrderReferenceProfile,
} from "./profile-references.ts";
import {
  salesDeliveryDetailStandardLayout,
  salesDeliveryDetailStudioView,
  salesDeliveryQuickStandardLayout,
  salesDeliveryQuickStudioView,
} from "./sales-deliveries.ts";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";
import {
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferQuickDraftStandardLayout,
  salesOfferQuickStandardLayout,
  salesOfferQuickStudioView,
  salesOfferRecordStandardLayout,
} from "./sales-offer-editor.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderDraftStandardLayout,
  salesOrderDraftCommercialTermsId,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
} from "./sales-order-record.ts";

const coverage = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.03-coverage.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const additions: { id: string; introducedIn: number }[] = coverage.fields;
const additionalFields = new Set(additions.map((field) => field.id));
const policy = {
  personalForm: true,
  fieldOrder: true,
  optionalVisibility: true,
  tabOrder: true,
  customGroups: true,
  lockedNodeIds: [],
};

type Standard = (locale: "de" | "en") => StudioLayout;
const records: { view: StudioView; standard: Standard; draft?: Standard }[] = [
  {
    view: salesOfferQuickStudioView,
    standard: salesOfferQuickStandardLayout,
    draft: salesOfferQuickDraftStandardLayout,
  },
  {
    view: salesOfferDetailStudioView,
    standard: salesOfferRecordStandardLayout,
    draft: salesOfferDraftStandardLayout,
  },
  {
    view: salesOrderQuickStudioView,
    standard: salesOrderQuickStandardLayout,
    draft: salesOrderQuickDraftStandardLayout,
  },
  {
    view: salesOrderDetailStudioView,
    standard: salesOrderDetailStandardLayout,
    draft: salesOrderDraftStandardLayout,
  },
  {
    view: salesDeliveryQuickStudioView,
    standard: salesDeliveryQuickStandardLayout,
  },
  {
    view: salesDeliveryDetailStudioView,
    standard: salesDeliveryDetailStandardLayout,
  },
  {
    view: salesInvoiceQuickStudioView,
    standard: salesInvoiceQuickStandardLayout,
    draft: salesInvoiceQuickDraftStandardLayout,
  },
  {
    view: salesInvoiceDetailStudioView,
    standard: salesInvoiceDetailStandardLayout,
    draft: salesInvoiceDetailDraftStandardLayout,
  },
];

function checkOverview(view: StudioView, configuration: unknown) {
  const validated = validateStudioLayout(view, configuration, "publish");
  if (!validated.ok) throw new Error(JSON.stringify(validated.issues));
  expect(validated.layout.schemaVersion).toBe(coverage.layoutVersion);
  const nodes = [...walkStudioNodes(validated.layout.nodes)];
  for (const { id, introducedIn } of additions.filter((field) =>
    field.id.startsWith("sales." + view.entity + "."),
  )) {
    expect(view.fields.find((field) => field.id === id)).toMatchObject({
      binding: id.split(".").at(-1),
      modes: ["view"],
      requiredIn: [],
      readOnlyIn: ["view"],
      readPermission: "sales.read",
      writePermission: null,
      introducedIn,
    });
    const placements = nodes.filter(
      ({ node }) => node.kind === "field" && node.fieldId === id,
    );
    expect(placements).toHaveLength(1);
    expect(placements[0].ancestors.map((item) => item.id)).toContain(
      "overview",
    );
  }
}

describe("AP08-UX.03 document header coverage", () => {
  it("uses the established record keys, modes and layouts", () => {
    expect(coverage.views).toEqual(
      records.map(({ view }) => ({
        viewKey: view.key,
        layoutType: view.standardLayout.layoutType,
        modes: view.modes,
      })),
    );
    expect([...additionalFields]).toEqual([
      "sales.offer.createdAt",
      "sales.order.netValue",
      "sales.order.availability",
      "sales.order.shippingStatus",
      "sales.delivery.netValue",
    ]);
    expect(coverage.exceptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "documentHeader", status: "native" }),
        expect.objectContaining({ id: "primaryAction", status: "protected" }),
        expect.objectContaining({ id: "draft", status: "protected" }),
      ]),
    );
  });

  it.each(salesOrderReferenceKeys)(
    "keeps the %s order starter publishable with the header placements",
    (role) => {
      const profile = salesOrderReferenceProfile(
        role,
        "en",
        salesOrderListTable,
      );
      for (const view of [
        salesOrderQuickStudioView,
        salesOrderDetailStudioView,
      ]) {
        const form = profile.views.find((entry) => entry.viewKey === view.key);
        if (form?.kind !== "form" || form.source !== "configuration")
          throw new Error(view.key);
        checkOverview(view, form.configuration);
      }
    },
  );

  describe.each(records)("$view.key", ({ view, standard, draft }) => {
    const catalog = coverage.documents[view.entity];
    const components = view.complexComponents ?? [];
    const { read, write, preview } = coverage.runtime;
    it("accounts for fields, authorized projections and editor permissions", () => {
      const ids = (items: readonly { id: string }[]) =>
        items.map((item) => item.id);
      expect(catalog.readOnly).toEqual(
        ids(view.fields.filter((field) => !field.writePermission)),
      );
      expect(catalog.editableInDraft).toEqual(
        ids(view.fields.filter((field) => field.writePermission === write)),
      );
      expect(catalog.native).toEqual(
        ids(
          components.filter(
            ({ id, permission }) =>
              permission !== write &&
              id !== salesOrderStudioComponentIds.deliveryShipping &&
              id !== salesOrderStudioComponentIds.workspaceSummary,
          ),
        ),
      );
      expect(catalog.draftComponents).toEqual(
        ids(components.filter((component) =>
          component.permission === write && component.id !== salesOrderDraftCommercialTermsId,
        )),
      );
      const dependency = (key: string) =>
        coverage.dependencies.find(({ id }: { id: string }) => id === key);
      for (const field of view.fields)
        expect(field.readPermission).toBe(
          dependency(field.id)?.permission ?? read,
        );
      for (const component of components) {
        const gate = dependency(component.id);
        expect(component.permission).toBe(
          gate?.permission ??
            (catalog.draftComponents.includes(component.id) || component.id === salesOrderDraftCommercialTermsId ? write : read),
        );
        expect(component.license).toBe(gate?.license);
        expect(component.preview).toBe(preview);
        expect(component.category).not.toBe("action");
      }
    });

    it("provides localized standards without a publication, keeping the native draft editors", () => {
      expect(standard("en")).toEqual(view.standardLayout);
      expect(Boolean(draft)).toBe(view.modes?.includes("edit"));
      for (const locale of ["de", "en"] as const) {
        checkOverview(view, standard(locale));
        if (!draft) continue;
        const editor = draft(locale);
        expect(validateStudioLayout(view, editor, "publish")).toMatchObject({
          ok: true,
        });
        const nodes = [...walkStudioNodes(editor.nodes)];
        expect(
          nodes.some(
            ({ node }) =>
              node.kind === "field" && additionalFields.has(node.fieldId),
          ),
        ).toBe(false);
        for (const id of catalog.draftComponents) {
          expect(
            nodes.filter(
              ({ node }) =>
                node.kind === "registered" && node.componentId === id,
            ),
          ).toHaveLength(1);
        }
      }
    });

    it("preserves published layouts without the additions and personal field widths on rebase", () => {
      const published = standard("de");
      for (const { node } of walkStudioNodes(published.nodes)) {
        if ("children" in node)
          node.children = node.children.filter(
            (child) =>
              child.kind !== "field" || !additionalFields.has(child.fieldId),
          );
      }
      const personal = structuredClone(published);
      const field = [...walkStudioNodes(personal.nodes)].find(
        ({ node }) => node.kind === "field",
      )!.node;
      field.span = 12;
      const migrated = migrateStudioLayout(view, published);
      expect(migrated.ok && migrated.layout).toEqual(published);
      const variant = validateStudioPersonalForm(
        view,
        published,
        personal,
        policy,
      );
      expect(variant.ok && variant.layout).toEqual(personal);
      const restored = rebaseStudioPersonalForm(
        view,
        published,
        personal,
        standard("de"),
        policy,
      );
      if (!restored) throw new Error(view.key);
      expect(
        [...walkStudioNodes(restored.nodes)].find(
          ({ node }) => node.id === field.id,
        )?.node.span,
      ).toBe(12);
    });

    it("rejects native action placements in shared and personal layouts", () => {
      const modified = standard("en");
      const placement = [...walkStudioNodes(modified.nodes)].find(
        ({ node }) => node.kind === "registered",
      )!.node;
      if (placement.kind !== "registered") throw new Error(view.key);
      expect(catalog.protected.length).toBeGreaterThan(0);
      placement.props = { action: catalog.protected[0] };
      expect(validateStudioLayout(view, modified, "publish").ok).toBe(false);
      delete placement.props;
      placement.componentId = "sales." + view.entity + ".primaryAction";
      expect(validateStudioLayout(view, modified, "publish").ok).toBe(false);
      expect(
        validateStudioPersonalForm(view, view.standardLayout, modified, policy)
          .ok,
      ).toBe(false);
    });
  });
});
