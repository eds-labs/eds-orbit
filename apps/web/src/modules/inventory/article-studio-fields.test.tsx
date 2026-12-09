import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { articleStudioFields } from "../../../../../packages/studio/src/inventory.ts";
import {
  articleAdditionalStudioMasterKey,
  articleFullMasterFieldId,
  fullArticleStudioFields,
} from "../../../../../packages/studio/src/inventory-full-fields.ts";
import type {
  StudioLayout,
  StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import type { ArticleDetail } from "./api";
import { useInventoryArticleDraft } from "./article-drafts";
import {
  articleMasterFields,
  initialArticleMaster,
} from "./article-master-api";
import { ArticleGeneralFields } from "./article-studio-fields";

vi.mock("@/components/workspace-context", () => ({
  useWorkspace: () => ({ project: { id: "synthetic-project" } }),
}));
vi.mock("./access", () => ({
  useInventoryAccess: () => ({ settings: false }),
}));

const layout: StudioLayout = {
  schemaVersion: 2,
  layoutType: "form",
  nodes: fullArticleStudioFields.map((field) => ({
    id: field.id,
    kind: "field",
    fieldId: field.id,
    span: field.defaultSpan,
  })),
};

const view: StudioView = {
  key: "inventory.article.detail",
  module: "inventory",
  entity: "article",
  label: { de: "Artikel", en: "Item" },
  fields: fullArticleStudioFields,
  standardLayout: layout,
  layoutTypes: ["form"],
};

const article: ArticleDetail = {
  id: "synthetic-article",
  sku: "ORB-TEST-01",
  name: "Synthetic Studio article",
  ean: null,
  unit: "piece",
  version: 1,
  master: {
    ...initialArticleMaster,
    releaseDate: "2026-01-15",
    customsCode: "TEST-100",
    internalNote: "Synthetic <internal note>",
  },
  categoryIds: [],
  primaryCategoryId: null,
  itemGroupId: null,
  itemGroup: null,
  tags: [],
  attributeQuality: "complete",
  manufacturerId: null,
  manufacturer: null,
  manufacturerPartNumber: null,
  brandId: null,
  brand: null,
  brandManufacturerMismatch: false,
  positions: [],
  baseUnitCode: "piece",
  identifiers: [],
  units: [],
};

function Record({ write, type }: { write: boolean; type?: "bundle" }) {
  const data = type
    ? { ...article, master: { ...article.master, articleType: type } }
    : article;
  const draft = useInventoryArticleDraft(data, {
    scopeKey: "synthetic-scope",
    articleId: data.id,
    base: "/api/synthetic/inventory",
    onSaved: () => {},
  });
  return (
    <ArticleGeneralFields
      article={data}
      draft={draft}
      base="/api/synthetic/inventory"
      id="synthetic-item"
      write={write}
      locale="en"
      layout={layout}
      view={view}
    />
  );
}

describe("full article Studio field coverage", () => {
  it("preserves every existing pilot definition and registers exactly one field per persisted master input", () => {
    expect(
      fullArticleStudioFields.slice(0, articleStudioFields.length),
    ).toEqual(articleStudioFields);
    expect(new Set(fullArticleStudioFields.map((field) => field.id)).size).toBe(
      fullArticleStudioFields.length,
    );
    expect(
      new Set(fullArticleStudioFields.map((field) => field.binding)).size,
    ).toBe(fullArticleStudioFields.length);
    expect(
      fullArticleStudioFields
        .map((field) => field.binding)
        .filter((binding) => binding.startsWith("master."))
        .sort(),
    ).toEqual(articleMasterFields.map((field) => `master.${field}`).sort());
    for (const field of articleMasterFields) {
      const registered = fullArticleStudioFields.find(
        ({ id }) => id === articleFullMasterFieldId(field),
      );
      expect(registered).toMatchObject({
        module: "inventory",
        entity: "article",
        readPermission: "inventory.read",
        writePermission: "inventory.write",
        modes: ["view", "edit"],
        readOnlyIn: ["view"],
      });
      if (field !== "condition")
        expect(articleAdditionalStudioMasterKey(registered!.id)).toBe(field);
    }
  });

  it("binds every registered field to a native stock form control and escapes notes", () => {
    const html = renderToStaticMarkup(<Record write />);
    for (const field of fullArticleStudioFields) {
      expect(html).toContain(`data-studio-field="${field.id}"`);
      expect(html).toContain(field.label.en);
    }
    expect(html).toMatch(/<input[^>]*type="date"[^>]*value="2026-01-15"/);
    expect(html).toMatch(/<input[^>]*value="TEST-100"/);
    expect(html).toContain("Synthetic &lt;internal note&gt;");
    expect(html).not.toContain("Synthetic <internal note>");
  });

  it("keeps full form permissions and native bundle restrictions in place", () => {
    const viewOnly = renderToStaticMarkup(<Record write={false} />);
    expect(viewOnly).toMatch(
      /<input[^>]*id="synthetic-item-master-customsCode"[^>]*readonly/i,
    );
    expect(viewOnly).toMatch(
      /<select[^>]*id="synthetic-item-master-articleType"[^>]*disabled/,
    );
    const bundle = renderToStaticMarkup(<Record write type="bundle" />);
    expect(bundle).toMatch(
      /<select[^>]*id="synthetic-item-master-stockMode"[^>]*disabled/,
    );
    expect(bundle).toMatch(
      /<input[^>]*id="synthetic-item-master-purchasingEnabled"[^>]*disabled/,
    );
    expect(bundle).toContain("Bundle availability comes from its components.");
  });
});
