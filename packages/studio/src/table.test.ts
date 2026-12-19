import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fullArticleStudioFields } from "./inventory-full-fields.ts";
import { partnerFields } from "./crm-partner.ts";
import { customerDetailStudioView } from "./sales-customer.ts";
import { supplierDetailStudioView } from "./purchasing-supplier.ts";
import {
  emptyStudioTablePreferences,
  migrateLegacyStudioTableLayout,
  projectStudioTableDefinition,
  studioTableFilterValues,
  validateStudioTableLayout,
  validateStudioTablePreferences,
  type StudioTableDefinition,
  type StudioTableLayout,
} from "./table.ts";
import {
  articleListTable,
  articleStockTable,
  partnerListTable,
  studioTableDefinitions,
  studioTableRegistry,
} from "./table-references.ts";

const articleLayout = () => structuredClone(articleListTable.standardLayout);
const filterState = (id: string, value: string | boolean) => ({
  id,
  visible: true,
  value: { operator: "equals" as const, value },
});

function replaceFilter(
  layout: StudioTableLayout,
  state: ReturnType<typeof filterState>,
) {
  return {
    ...layout,
    filters: layout.filters.map((entry) =>
      entry.id === state.id ? state : entry,
    ),
  };
}

function editedArticleLayout(): StudioTableLayout {
  const layout = articleLayout();
  const sku = layout.columns.find(({ id }) => id === "sku")!;
  const ean = layout.columns.find(({ id }) => id === "ean")!;
  layout.columns = [
    {
      ...ean,
      visible: true,
      width: 194,
      pin: "right",
      align: "center",
      format: "truncate",
    },
    { ...sku, width: 180, pin: "left" },
    ...layout.columns.filter(({ id }) => id !== "ean" && id !== "sku"),
  ];
  layout.sorting = [{ id: "name", direction: "desc" }];
  layout.options = {
    density: "compact",
    striped: true,
    stickyHeader: true,
    gridLines: true,
    rowHeight: "short",
  };
  return layout;
}

describe("Studio table registries", () => {
  it("has unique scoped IDs, registered field references and valid delivered layouts", () => {
    const fields = [
      ...fullArticleStudioFields,
      ...partnerFields,
      ...customerDetailStudioView.fields,
      ...supplierDetailStudioView.fields,
    ].map(({ id }) => id);
    expect(studioTableRegistry.size).toBe(studioTableDefinitions.length);
    expect(
      new Set(studioTableDefinitions.map(({ viewKey }) => viewKey)).size,
    ).toBe(studioTableDefinitions.length);
    for (const def of studioTableDefinitions) {
      expect(new Set(def.columns.map(({ id }) => id)).size).toBe(
        def.columns.length,
      );
      expect(new Set(def.filters.map(({ id }) => id)).size).toBe(
        def.filters.length,
      );
      expect(def.columns.every(({ tableId }) => tableId === def.id)).toBe(true);
      expect(
        def.columns.every(
          ({ fieldId }) => !fieldId || fields.some((id) => id === fieldId),
        ),
      ).toBe(true);
      expect(validateStudioTableLayout(def, def.standardLayout)).toEqual({
        ok: true,
        layout: def.standardLayout,
      });
    }
    expect(
      studioTableRegistry.get("inventory.article.list")?.pagination,
    ).toEqual({ mode: "server", pageSize: 25, maxPageSize: 100 });
    expect(partnerListTable.permission).toBe("crm.read");
    expect(articleStockTable.sorts).toEqual([]);
    expect(
      studioTableDefinitions.every(
        ({ features }) => features.exports.length === 0,
      ),
    ).toBe(true);
  });

  it("keeps the machine-readable registry-coverage catalog complete", () => {
    const raw = readFileSync(
      new URL(
        "../../../docs/erp/requirements/orbit-studio-04-coverage.json",
        import.meta.url,
      ),
      "utf8",
    );
    const coverage = JSON.parse(raw) as {
      tables: Array<{
        tableId: string;
        columns: Array<{ id: string; status: string }>;
        filters: Array<{ id: string }>;
        sorts: Array<{ id: string }>;
      }>;
      exceptions: unknown[];
    };
    const ap04 = [articleListTable, partnerListTable, articleStockTable];
    expect(coverage.tables).toHaveLength(ap04.length);
    for (const def of ap04) {
      const entry = coverage.tables.find(({ tableId }) => tableId === def.id);
      expect(entry?.columns.map(({ id, status }) => `${id}:${status}`)).toEqual(
        def.columns.map(({ id, status }) => `${id}:${status}`),
      );
      expect(entry?.filters.map(({ id }) => id)).toEqual(
        def.filters.map(({ id }) => id),
      );
      expect(entry?.sorts.map(({ id }) => id)).toEqual(
        def.sorts.map(({ id }) => id),
      );
    }
    expect(coverage.exceptions.length).toBeGreaterThan(0);
  });
});

describe("Studio table layouts", () => {
  it("preserves order, visible column selections, widths, pinning and appearance", () => {
    const layout = editedArticleLayout();
    expect(
      validateStudioTableLayout(
        articleListTable,
        JSON.parse(JSON.stringify(layout)),
      ),
    ).toEqual({ ok: true, layout });
  });

  it("offers new authorized price columns when reading an older saved layout", () => {
    const original = {
      ...articleListTable.standardLayout,
      columns: articleListTable.standardLayout.columns.filter(({ id }) =>
        !articleListTable.columns.find((entry) => entry.id === id)?.appendToStoredLayouts,
      ),
    };
    const upgrade = validateStudioTableLayout(articleListTable, original, "stored");
    expect(upgrade.ok).toBe(true);
    if (!upgrade.ok) return;
    expect(upgrade.layout.columns.slice(0, original.columns.length)).toEqual(original.columns);
    expect(upgrade.layout.columns.find(({ id }) => id === "saleNet")).toMatchObject({ visible: false });
    expect(original.columns.some(({ id }) => id === "saleNet")).toBe(false);
  });

  it("rejects unknown capability ids, malicious metadata, invalid sizes and unsupported formats", () => {
    const input = editedArticleLayout();
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        rows: [{ purchasePrice: 42 }],
      }),
    ).toMatchObject({ ok: false });
    expect(validateStudioTableLayout(partnerListTable, input)).toMatchObject({
      ok: false,
    });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        columns: [
          ...input.columns,
          { id: "purchasePrice", visible: true, width: 170 },
        ],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        columns: [...input.columns, input.columns[0]],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        columns: input.columns.map((state) =>
          state.id === "ean"
            ? { ...state, width: 650, format: "small" }
            : state,
        ),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        columns: input.columns.map((state) =>
          state.id === "name" ? { ...state, visible: false } : state,
        ),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        sorting: [
          { id: "name", direction: "desc" },
          { id: "sku", direction: "asc" },
        ],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...input,
        sorting: [{ id: "purchasePrice", direction: "asc" }],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleStockTable, {
        ...articleStockTable.standardLayout,
        sorting: [{ id: "onHand", direction: "asc" }],
      }),
    ).toMatchObject({ ok: false });
  });

  it("validates typed defaults, allows only native filters, and checks native query dependencies", () => {
    const layout = replaceFilter(
      articleLayout(),
      filterState("originCountry", "DE"),
    );
    expect(validateStudioTableLayout(articleListTable, layout).ok).toBe(true);
    expect(studioTableFilterValues(layout)).toEqual({ originCountry: "DE" });
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("originCountry", "ZZ")),
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("releaseDate", "2026-02-31")),
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("category", "foreign-project")),
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("articleType", "commodity")),
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("attributeFilters", "[]")),
      ).ok,
    ).toBe(false);
    expect(
      validateStudioTableLayout(
        articleListTable,
        replaceFilter(layout, filterState("mediaDocumentMissing", true)),
      ).ok,
    ).toBe(false);
    const docs = replaceFilter(
      replaceFilter(layout, filterState("mediaDocumentMissing", true)),
      filterState("mediaDocumentType", "datasheet"),
    );
    expect(validateStudioTableLayout(articleListTable, docs).ok).toBe(true);
    expect(
      validateStudioTableLayout(articleListTable, {
        ...layout,
        filters: [...layout.filters, filterState("purchasePrice", true)],
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateStudioTableLayout(articleListTable, {
        ...layout,
        filters: layout.filters.filter(({ id }) => id !== "category"),
      }),
    ).toMatchObject({ ok: false });
  });

  it("ignores retired columns on stored reads and never inserts new optional columns into publications", () => {
    const standard = articleLayout();
    const older = {
      ...standard,
      columns: [
        ...standard.columns.filter(({ id }) => id !== "documentCount"),
        { id: "bundleCost", visible: true, width: 180 },
      ],
      sorting: [{ id: "bundleCost", direction: "asc" as const }],
    };
    expect(validateStudioTableLayout(articleListTable, older).ok).toBe(false);
    const migrated = validateStudioTableLayout(
      articleListTable,
      older,
      "stored",
    );
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) return;
    expect(migrated.layout.sorting).toEqual([]);
    expect(migrated.layout.columns.map(({ id }) => id)).not.toContain(
      "documentCount",
    );
    expect(migrated.layout.columns.map(({ id }) => id)).not.toContain(
      "bundleCost",
    );
    expect(migrated.layout.columns.find(({ id }) => id === "sku")).toEqual(
      standard.columns.find(({ id }) => id === "sku"),
    );
  });

  it("hides dependent filter metadata and defaults when their authority is missing", () => {
    const projectionKey = "mediaDocumentType";
    const withMediaDefaults = replaceFilter(
      replaceFilter(articleLayout(), filterState(projectionKey, "datasheet")),
      filterState("mediaDocumentMissing", true),
    );
    const definition: StudioTableDefinition = {
      ...articleListTable,
      standardLayout: withMediaDefaults,
      filters: articleListTable.filters.map((filter) =>
        filter.id === projectionKey
          ? { ...filter, license: "restricted-media" }
          : filter,
      ),
    };
    const projected = projectStudioTableDefinition(
      definition,
      ({ license }) => !license,
    );
    expect(projected?.filters.map(({ id }) => id)).not.toContain(projectionKey);
    expect(projected?.filters.map(({ id }) => id)).not.toContain(
      "mediaDocumentMissing",
    );
    expect(projected?.filterRules).not.toContainEqual(
      expect.objectContaining({ requires: projectionKey }),
    );
    expect(studioTableFilterValues(projected!.standardLayout)).toEqual({});
  });

  it("projects restricted columns and sorts before returning registry metadata and defaults", () => {
    const def: StudioTableDefinition = {
      ...articleListTable,
      columns: articleListTable.columns.map((column) =>
        column.id === "reserved"
          ? { ...column, permission: "confidential.read" }
          : column,
      ),
    };
    const projected = projectStudioTableDefinition(
      def,
      ({ permission }) => !permission,
    );
    expect(projected?.columns.map(({ id }) => id)).not.toContain("reserved");
    expect(projected?.sorts.map(({ id }) => id)).not.toContain("reserved");
    expect(projected?.standardLayout.columns.map(({ id }) => id)).not.toContain(
      "reserved",
    );
    const wronglyProtected = {
      ...def,
      columns: def.columns.map((column) =>
        column.id === "reserved" ? { ...column, protected: true } : column,
      ),
    };
    expect(
      projectStudioTableDefinition(
        wronglyProtected,
        ({ permission }) => !permission,
      ),
    ).toBeNull();
  });
});

describe("personal table preferences", () => {
  it("validates several independent named views, without changing the table standard", () => {
    const layout = editedArticleLayout();
    const prefs = {
      ...emptyStudioTablePreferences,
      defaultId: "warehouse",
      activeId: "general",
      quick: layout,
      views: [
        { id: "general", name: "Standard", layout },
        { id: "warehouse", name: "Lager", layout: articleLayout() },
      ],
    };
    expect(validateStudioTablePreferences(articleListTable, prefs)).toEqual({
      ok: true,
      preferences: prefs,
    });
    expect(articleListTable.standardLayout.options.density).toBe("normal");
    expect(
      validateStudioTablePreferences(articleListTable, {
        ...prefs,
        views: prefs.views.slice(0, 1),
      }).ok,
    ).toBe(false);
    expect(
      validateStudioTablePreferences(
        articleListTable,
        { ...prefs, activeId: "unknown" },
        "stored",
      ),
    ).toMatchObject({ ok: true, preferences: { activeId: null } });
    expect(validateStudioTablePreferences(partnerListTable, prefs).ok).toBe(
      false,
    );
  });

  it("preserves previous widths and sort and safely omits a retired placeholder", () => {
    const migrated = migrateLegacyStudioTableLayout(articleListTable, {
      columns: [
        { id: "ean", visible: true, width: 225 },
        { id: "name", visible: false, width: 256 },
        { id: "bundleCost", visible: true, width: 123 },
      ],
      sort: { id: "name", direction: "desc" },
    });
    expect(migrated?.columns.slice(0, 2)).toEqual([
      { id: "ean", visible: true, width: 225 },
      { id: "name", visible: true, width: 256 },
    ]);
    expect(migrated?.sorting).toEqual([{ id: "name", direction: "desc" }]);
    expect(migrated?.columns.map(({ id }) => id)).not.toContain("bundleCost");
  });
});
