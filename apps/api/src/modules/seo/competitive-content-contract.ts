import { z } from "zod";

export const contentPageListQuery = z.strictObject({
  query: z.string().trim().max(160).optional(),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const contentPageUrl = z.url({ protocol: /^https?$/ }).max(2_048);
export const contentPageDetailQuery = z.strictObject({ url: contentPageUrl });
export const manualContentPageInput = z.strictObject({
  url: contentPageUrl,
  language: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/)
    .nullish(),
  pageType: z.string().trim().min(1).max(60).nullable().optional(),
  present: z.boolean().default(true),
});

export const clusterSuggestionQuery = contentPageListQuery.omit({
  query: true,
});
export const clusterSuggestionApplication = z.strictObject({
  suggestionId: z.string().regex(/^[a-f0-9]{64}$/),
  clusterId: z.uuid(),
  keywordIds: z.array(z.uuid()).min(1).max(20),
});

export const inventoryAuditPage = z.object({
  url: contentPageUrl,
  httpStatus: z.int().min(100).max(599).nullable(),
  redirectUrl: contentPageUrl.nullable(),
  canonicalUrl: contentPageUrl.nullable(),
  language: z.string().max(40).nullable(),
  pageType: z.string().max(60).nullable(),
  hreflang: z
    .array(
      z.object({
        language: z.string().max(40),
        url: contentPageUrl.nullable(),
      }),
    )
    .max(40),
  title: z.string().max(1_024).nullable(),
  description: z.string().max(600).nullable(),
  headings: z
    .array(
      z.object({ level: z.int().min(1).max(6), text: z.string().max(256) }),
    )
    .max(25),
  internalLinks: z.array(contentPageUrl).max(40),
  noindex: z.boolean().nullable(),
  htmlAnalyzed: z.boolean(),
});

export const auditInventorySnapshot = z.object({
  auditRunId: z.uuid(),
  pages: z.array(inventoryAuditPage).max(150),
  sitemapUrls: z.array(contentPageUrl).max(250),
  truncated: z.boolean(),
});
export type InventoryAuditPage = z.infer<typeof inventoryAuditPage>;
export type AuditInventorySnapshot = z.infer<typeof auditInventorySnapshot>;
export type ContentPageListQuery = z.infer<typeof contentPageListQuery>;
export type ManualContentPageInput = z.infer<typeof manualContentPageInput>;
export type ClusterSuggestionApplication = z.infer<
  typeof clusterSuggestionApplication
>;

export type ContentPageSource =
  | "manual"
  | "audit"
  | "sitemap"
  | "search_console"
  | "cms"
  | "keyword_mapping"
  | "rank_tracking"
  | "registered_website";
export type InventorySource = {
  source: ContentPageSource;
  observedAt: string | null;
};
export type InventorySearchConsole = {
  clicks: number;
  impressions: number;
  ctr: number | null;
  averagePosition: number | null;
  observedAt: string;
  period: { startDate: string; endDate: string } | null;
};
export type InventoryKeyword = {
  id: string;
  keyword: string;
  country: string;
  language: string;
  role: "primary" | "secondary";
  clusterId: string | null;
};
export type ContentInventoryItem = Omit<InventoryAuditPage, "htmlAnalyzed"> & {
  sources: InventorySource[];
  indexStatus: string | null;
  observedAt: string | null;
  keywords: InventoryKeyword[];
  searchConsole: InventorySearchConsole | null;
  lastPublishedAt: string | null;
};
