import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  salesOfferListQuery,
  salesOfferSorts,
  salesOfferStatuses,
} from "../../schemas/src/sales-offer-list.ts";
import {
  studioFieldVisible,
  validateStudioLayout,
  walkStudioNodes,
} from "./layout.ts";
import {
  canUseSalesOfferDraftStudioLayout,
  canUseSalesOfferRecordStudioLayout,
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferLineEditorId,
  salesOfferQuickDraftStandardLayout,
  salesOfferQuickStandardLayout,
  salesOfferQuickStudioView,
  salesOfferRecordStandardLayout,
  salesOfferRecordStudioComponentIds,
  salesOfferStudioFieldIds,
  salesOfferTotalsId,
} from "./sales-offer-editor.ts";
import {
  salesOfferListColumns,
  salesOfferListTable,
} from "./sales-offer-list.ts";
import { validateStudioTableLayout } from "./table.ts";
import { studioTableRegistry } from "./table-references.ts";

const presentations = [
  {
    view: salesOfferDetailStudioView,
    read: salesOfferRecordStandardLayout,
    edit: salesOfferDraftStandardLayout,
    editModes: ["create", "edit"],
  },
  {
    view: salesOfferQuickStudioView,
    read: salesOfferQuickStandardLayout,
    edit: salesOfferQuickDraftStandardLayout,
    editModes: ["edit"],
  },
] as const;

describe("AP08.08 Studio Offers workspace", () => {
  it("uses the owning server filters, paging and stable sortable columns", () => {
    const table = salesOfferListTable;
    expect(studioTableRegistry.get("sales.offers")).toBe(table);
    expect(table.viewKey).toBe("sales.offer.list");
    expect(table.columns.map(({ id }) => id)).toEqual([
      ...salesOfferListColumns,
    ]);
    expect(table.standardLayout.columns.map(({ id }) => id)).toEqual([
      "reference",
      "customerName",
      "status",
      "validThrough",
      "revision",
      "updatedAt",
    ]);
    expect(
      table.standardLayout.columns.reduce(
        (total, { width }) => total + width,
        0,
      ),
    ).toBeLessThanOrEqual(820);
    expect(table.columns.find(({ id }) => id === "reference")).toMatchObject({
      protected: true,
      sortable: true,
      filterable: true,
    });
    expect(table.filters.map(({ queryKey }) => queryKey)).toEqual([
      "q",
      "status",
    ]);
    expect(table.filters[1]?.values).toEqual(salesOfferStatuses);
    expect(table.sorts.map(({ queryKey }) => queryKey)).toEqual(
      salesOfferSorts,
    );
    const defaults = salesOfferListQuery.parse({});
    expect(table.pagination).toMatchObject({
      mode: "server",
      pageSize: defaults.pageSize,
    });
    expect(table.standardLayout.sorting).toEqual([
      { id: defaults.sort, direction: defaults.direction },
    ]);
    expect(
      salesOfferListQuery.safeParse({ pageSize: table.pagination.maxPageSize })
        .success,
    ).toBe(true);
    expect(
      salesOfferListQuery.safeParse({
        pageSize: table.pagination.maxPageSize + 1,
      }).success,
    ).toBe(false);
    expect(
      validateStudioTableLayout(table, table.standardLayout, "publish").ok,
    ).toBe(true);
    expect(table.actions).toEqual([]);
    expect(table.features.exports).toEqual([]);
  });

  it.each(presentations)(
    "registers protected read and draft placements for $view.key",
    ({ view, read, edit, editModes }) => {
      expect(view.complexComponents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: salesOfferLineEditorId,
            permission: "sales.write",
            state: "shared",
            modes: editModes,
            views: [view.key],
          }),
          expect.objectContaining({
            id: salesOfferTotalsId,
            permission: "sales.write",
            modes: editModes,
          }),
        ]),
      );
      expect(
        view.fields.find(
          ({ id }) => id === salesOfferStudioFieldIds.validThrough,
        ),
      ).toMatchObject({
        modes: view.modes,
        requiredIn: [],
        readOnlyIn: ["view"],
        readPermission: "sales.read",
        writePermission: "sales.write",
      });
      for (const id of Object.values(salesOfferRecordStudioComponentIds)) {
        expect(
          view.complexComponents.find((component) => component.id === id),
        ).toMatchObject({
          modes: ["view"],
          permission: "sales.read",
          preview: "synthetic",
        });
      }
      for (const locale of ["de", "en"] as const) {
        const reading = read(locale);
        const editing = edit(locale);
        expect(validateStudioLayout(view, reading, "publish").ok).toBe(true);
        expect(validateStudioLayout(view, editing, "publish").ok).toBe(true);
        expect(canUseSalesOfferDraftStudioLayout(editing)).toBe(true);
        expect(canUseSalesOfferRecordStudioLayout(reading)).toBe(true);
        expect(
          [...walkStudioNodes(reading.nodes)].filter(({ node }) => {
            if (node.kind !== "field") return false;
            const field = view.fields.find(({ id }) => id === node.fieldId);
            return field && studioFieldVisible(field, node, "view");
          }),
        ).toHaveLength(Object.keys(salesOfferStudioFieldIds).length);
      }
    },
  );

  it("keeps historical editor-only publications and restores the native read record for them", () => {
    const legacy = salesOfferDraftStandardLayout("en");
    legacy.nodes = legacy.nodes.filter(({ kind }) => kind === "registered");
    expect(
      validateStudioLayout(salesOfferDetailStudioView, legacy, "publish").ok,
    ).toBe(true);
    expect(canUseSalesOfferDraftStudioLayout(legacy)).toBe(true);
    expect(canUseSalesOfferRecordStudioLayout(legacy)).toBe(false);

    const locked = {
      ...legacy,
      nodes: [
        {
          id: "read-position",
          kind: "registered" as const,
          componentId: salesOfferRecordStudioComponentIds.positions,
          span: 12 as const,
        },
      ],
    };
    expect(
      validateStudioLayout(salesOfferDetailStudioView, locked, "publish").ok,
    ).toBe(true);
    expect(canUseSalesOfferRecordStudioLayout(locked)).toBe(true);
    expect(canUseSalesOfferDraftStudioLayout(locked)).toBe(false);

    const invalid = {
      ...legacy,
      nodes: [{ ...locked.nodes[0]!, componentId: "sales.offer.accept" }],
    };
    expect(
      validateStudioLayout(salesOfferQuickStudioView, invalid, "publish").ok,
    ).toBe(false);
  });

  it("documents current view modes and keeps lifecycle operations outside the registry", () => {
    const coverage = JSON.parse(
      readFileSync(
        new URL(
          "../../../docs/erp/requirements/orbit-erp-ap08/studio-ap08.08-coverage.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(coverage.views).toMatchObject([
      { viewKey: salesOfferListTable.viewKey, tableId: salesOfferListTable.id },
      ...presentations.map(({ view }) => ({
        viewKey: view.key,
        modes: view.modes,
      })),
    ]);
    for (const action of ["save", "release", "accept", "reject", "createOrder"])
      expect(coverage.bindings).toContainEqual(
        expect.objectContaining({ id: action, status: "protected" }),
      );
  });
});

describe("AP08-UX.15 shared offer editing in Studio", () => {
  it.each(presentations)("retains stable edit placements in $view.key", ({ view, edit, editModes }) => {
    const coverage = JSON.parse(readFileSync(
      new URL("../../../docs/erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.15-coverage.json", import.meta.url),
      "utf8",
    ));
    const listed = coverage.views.find(({ viewKey }: { viewKey: string }) => viewKey === view.key);
    expect(listed.components).toContain(salesOfferLineEditorId);
    expect(listed.fields).toContain(salesOfferStudioFieldIds.validThrough);
    expect(view.complexComponents.find(({ id }) => id === salesOfferLineEditorId))
      .toMatchObject({
        modes: editModes,
        permission: "sales.write",
        state: "shared",
        dataNeeds: ["sales.offer.draft.lines"],
      });
    const layout = edit("en");
    const placement = [...walkStudioNodes(layout.nodes)].find(({ node }) =>
      node.kind === "registered" && node.componentId === salesOfferLineEditorId,
    );
    expect(placement?.node.id).toBe("panel-offer-lines");
    expect(validateStudioLayout(view, layout, "publish").ok).toBe(true);
    expect(canUseSalesOfferDraftStudioLayout(layout)).toBe(true);
    expect(coverage.exceptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "offerDraftSave", status: "protected" }),
      expect.objectContaining({ id: "offerLifecycle", status: "protected" }),
    ]));
  });
});
