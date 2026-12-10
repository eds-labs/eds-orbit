import { describe, expect, it } from "vitest";
import { validateStudioLayout } from "./layout.ts";
import {
  supplierDetailStudioView,
  supplierListTable,
  supplierQuickStudioView,
  supplierStandardLayout,
  supplierStudioComponentIds,
  supplierStudioTables,
} from "./purchasing-supplier.ts";
import { validateStudioTableLayout } from "./table.ts";
import { supplierColumn } from "../../schemas/src/purchasing.ts";

describe("Purchasing supplier Studio registry", () => {
  it("validates the separate localized quick and detail layouts", () => {
    for (const locale of ["de", "en"] as const) {
      for (const [view, placement] of [
        [supplierDetailStudioView, "detail"],
        [supplierQuickStudioView, "quick"],
      ] as const) {
        expect(
          validateStudioLayout(view, supplierStandardLayout(locale, placement)),
        ).toMatchObject({ ok: true });
        expect(new Set(view.fields.map(({ id }) => id)).size).toBe(
          view.fields.length,
        );
      }
    }
  });

  it("rejects placing a heavy owner action panel in a quick view", () => {
    expect(
      validateStudioLayout(supplierQuickStudioView, {
        schemaVersion: 2,
        layoutType: "form",
        nodes: [
          {
            id: "conditions",
            kind: "registered",
            componentId: supplierStudioComponentIds.conditions,
            span: 12,
          },
        ],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioLayout(supplierQuickStudioView, {
        schemaVersion: 2,
        layoutType: "form",
        nodes: [
          {
            id: "foreigner",
            kind: "registered",
            componentId: "crm.partner.notes",
            span: 12,
          },
        ],
      }),
    ).toMatchObject({ ok: false });
  });

  it("uses only the existing list sort contract and safe projections", () => {
    expect(
      supplierListTable.sorts.map(({ queryKey }) => queryKey).sort(),
    ).toEqual([...supplierColumn.options].sort());
    expect(supplierListTable.filters.map(({ queryKey }) => queryKey)).toEqual([
      "q",
      "state",
      "groupId",
    ]);
    expect(supplierListTable.legacyPreferenceId).toBe("purchasing.suppliers");
    expect(
      supplierListTable.columns.some(
        ({ id }) => id.includes("Price") || id.includes("Payment"),
      ),
    ).toBe(false);
  });

  it("opens each localized table with its own valid layout and preserves server pagination", () => {
    expect(
      new Set(supplierStudioTables.map(({ viewKey }) => viewKey)).size,
    ).toBe(supplierStudioTables.length);
    for (const definition of supplierStudioTables) {
      expect(
        validateStudioTableLayout(definition, definition.standardLayout),
      ).toMatchObject({ ok: true });
      expect(definition.pagination.mode).toBe("server");
      expect(definition.features.exports).toEqual([]);
    }
  });
});
