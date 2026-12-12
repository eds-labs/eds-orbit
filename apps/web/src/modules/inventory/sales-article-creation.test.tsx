import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { selectionForCreatedSalesArticle } from "./sales-article-creation";
import { CreateArticleDialog } from "./setup-dialogs";

const article = {
  id: "created-article",
  sku: "SKU-17",
  name: "Synthetic valve",
  unit: "piece",
  master: {
    lifecycle: "active",
    articleType: "stock",
    stockMode: "tracked",
    eligibility: { sale: null, purchase: null, stock: null },
  } as const,
  positions: [{ id: "new-position", location: "Rack A" }],
};

describe("selecting a contextually created Inventory article", () => {
  it("uses the exact newly created position when Sales requires tracked stock", () => {
    expect(selectionForCreatedSalesArticle(article)).toEqual({
      articleId: "created-article",
      sku: "SKU-17",
      name: "Synthetic valve",
      unit: "piece",
      itemId: "new-position",
      location: "Rack A",
    });
    expect(
      selectionForCreatedSalesArticle({ ...article, positions: [] }),
    ).toBeNull();
    expect(
      selectionForCreatedSalesArticle({
        ...article,
        positions: [
          ...article.positions,
          { id: "other-position", location: "Rack B" },
        ],
      }),
    ).toBeNull();
  });

  it("selects an active service by article ID and excludes drafts and forbidden types", () => {
    const service = {
      ...article,
      name: "Synthetic service",
      unit: "h",
      master: {
        ...article.master,
        articleType: "service",
        stockMode: "none",
      } as const,
      positions: [],
    };
    expect(selectionForCreatedSalesArticle(service)).toEqual({
      articleId: "created-article",
      sku: "SKU-17",
      name: "Synthetic service",
      unit: "h",
    });
    expect(
      selectionForCreatedSalesArticle({
        ...service,
        master: { ...service.master, lifecycle: "draft" },
      }),
    ).toBeNull();
    expect(
      selectionForCreatedSalesArticle({
        ...service,
        master: {
          ...service.master,
          eligibility: {
            ...service.master.eligibility,
            sale: "ARTICLE_SALE_DISABLED",
          },
        },
      }),
    ).toBeNull();
    expect(
      selectionForCreatedSalesArticle({
        ...service,
        master: { ...service.master, articleType: "bundle" },
      }),
    ).toBeNull();
  });

  it("uses the native form with a required location and preserves ordinary Inventory draft creation", () => {
    const props = {
      base: "/projects/project/inventory",
      locale: "en" as const,
      locations: ["Rack A"],
      unitCatalog: {
        data: null,
        last: null,
        fresh: null,
        loading: true,
        error: null,
        refresh: vi.fn(),
      },
      onClose: vi.fn(),
      onCreated: vi.fn(),
    };
    const standalone = renderToStaticMarkup(<CreateArticleDialog {...props} />);
    const contextual = renderToStaticMarkup(
      <CreateArticleDialog {...props} purpose="sales" />,
    );
    expect(standalone).toContain('value="bundle"');
    expect(standalone).toContain("Activate immediately after validation");
    expect(standalone).toContain("Save item");
    expect(contextual).not.toContain('value="bundle"');
    expect(contextual).toContain("The item is activated after validation");
    expect(contextual).toContain("Save and select item");
    expect(contextual.match(/<input[^>]*name="location"[^>]*>/)?.[0]).toContain(
      "required",
    );
  });
});
