import { z } from "zod";
import { salesLineCatalogView } from "./sales-line.ts";

const pageQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};
const searchQuery = {
  ...pageQuery,
  q: z
    .string()
    .trim()
    .max(160)
    .regex(/^[^\x00-\x1f\x7f]*$/u)
    .default(""),
};
const pageView = { page: z.int().positive(), hasMore: z.boolean() };

export const salesOverviewQuery = z.object({
  includeCatalog: z.enum(["true", "false"]).default("true"),
});

export const salesArticleSearchQuery = z.strictObject(searchQuery);
export const salesArticleReferenceQuery = z
  .strictObject({
    ...pageQuery,
    articleId: z.uuid().optional(),
    itemId: z.uuid().optional(),
  })
  .refine(({ articleId, itemId }) => Boolean(articleId) !== Boolean(itemId));
export const salesArticleSearchView = z.object({
  ...pageView,
  availability: salesLineCatalogView.shape.availability,
  items: z.array(
    salesLineCatalogView.shape.stockArticles.element.extend({
      kind: z.enum(["stock", "nonstock", "service", "set"]),
      isVariant: z.boolean(),
      available: z.int().nullable(),
    }),
  ),
});
export const salesArticleReferenceView = salesLineCatalogView.extend({
  ...pageView,
  items: z.array(
    salesLineCatalogView.shape.items.element.extend({ available: z.int() }),
  ),
});

export const salesCustomerSearchQuery = z
  .strictObject({
    ...searchQuery,
    customerId: z.uuid().optional(),
    companyId: z.uuid().optional(),
    includeCompanies: z.enum(["true", "false"]).default("false"),
  })
  .refine(({ customerId, companyId }) => !customerId || !companyId);
export const salesCustomerSearchView = z.object({
  ...pageView,
  items: z.array(
    z.object({
      customerId: z.uuid().nullable(),
      companyId: z.uuid().nullable(),
      name: z.string(),
      number: z.int().nullable(),
      formattedNumber: z.string().nullable(),
      city: z.string().nullable(),
    }),
  ),
});

export type SalesArticleSearchView = z.output<typeof salesArticleSearchView>;
export type SalesArticleReferenceView = z.output<
  typeof salesArticleReferenceView
>;
export type SalesCustomerSearchView = z.output<typeof salesCustomerSearchView>;
