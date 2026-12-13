import { z } from "zod";

export const competitiveCapabilities = [
  "rankTracking",
  "serpAnalysis",
  "competitorIntelligence",
] as const;
export const competitiveCapability = z.enum(competitiveCapabilities);
const market = {
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  language: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2,3}(?:-[a-z]{2})?$/),
};
const serpContext = {
  ...market,
  engine: z.literal("google"),
  device: z.enum(["desktop", "mobile"]),
  location: z.number().int().positive().max(999_999_999).optional(),
  depth: z.number().int().min(10).max(100),
};
const boundedKeyword = z
  .string()
  .normalize("NFKC")
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !/[\p{Cc}]/u.test(value));
export const providerDomain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
export const trackingTerms = z.strictObject({
  ...serpContext,
  keywordId: z.uuid(),
  intervalHours: z.number().int().min(1).max(720),
  competitorIds: z.array(z.uuid()).max(10).default([]),
  maxCostMicros: z
    .number()
    .int()
    .positive()
    .max(1_000_000)
    .nullable()
    .optional(),
});
export const approvalFields = {
  approvedEstimateMicros: z.number().int().positive().max(1_000_000),
  quoteBinding: z.string().regex(/^[a-f0-9]{64}$/),
};
export const trackingSave = trackingTerms.extend({
  id: z.uuid().optional(),
  enabled: z.boolean(),
  approvedEstimateMicros: approvalFields.approvedEstimateMicros.optional(),
  quoteBinding: approvalFields.quoteBinding.optional(),
});
export const trackingState = z.strictObject({ enabled: z.boolean() });
export const trackingRun = z.strictObject({
  ...approvalFields,
  idempotencyKey: z.uuid(),
});

export const competitorStatus = z.enum(["suggested", "active", "dismissed"]);
export const competitorWrite = z.strictObject({
  ...market,
  id: z.uuid().optional(),
  domain: providerDomain,
  name: z.string().trim().min(1).max(100).nullable().optional(),
  status: competitorStatus.default("active"),
});
const competitorSearch = z.strictObject({
  ...market,
  mode: z.enum(["discover", "keywords", "pages", "shared", "exclusive"]),
  competitorId: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(30),
});
export const nativeCompetitiveRequest = z.union([
  z.strictObject({
    capability: z.literal("serpAnalysis"),
    input: z.strictObject({ ...serpContext, keyword: boundedKeyword }),
  }),
  z.strictObject({
    capability: z.literal("competitorIntelligence"),
    input: competitorSearch,
  }),
]);
export const paidCompetitiveRequest = z.union([
  nativeCompetitiveRequest.options[0].extend({
    ...approvalFields,
    idempotencyKey: z.uuid(),
  }),
  nativeCompetitiveRequest.options[1].extend({
    ...approvalFields,
    idempotencyKey: z.uuid(),
  }),
]);
export const storedCompetitiveRequest = z.union([
  z.strictObject({ request: nativeCompetitiveRequest }),
  z.strictObject({
    trackingId: z.uuid(),
    revision: z.number().int().positive(),
    scheduled: z.boolean(),
  }),
]);
export const competitivePage = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export const rankHistoryQuery = competitivePage.extend({
  trackingId: z.uuid().optional(),
  competitorId: z.uuid().optional(),
  url: z.url().max(2048).optional(),
});
export const competitorQuery = competitivePage.extend({
  country: market.country.optional(),
  language: market.language.optional(),
  status: competitorStatus.optional(),
});
export const competitiveResearchQuery = competitivePage.extend({
  capability: competitiveCapability.optional(),
});

export type TrackingTerms = z.output<typeof trackingTerms>;
export type TrackingSave = z.output<typeof trackingSave>;
export type CompetitorWrite = z.output<typeof competitorWrite>;
export type CompetitorQuery = z.output<typeof competitorQuery>;
export type NativeCompetitiveRequest = z.output<
  typeof nativeCompetitiveRequest
>;
export type CompetitiveResearchQuery = z.output<
  typeof competitiveResearchQuery
>;
export type RankHistoryQuery = z.output<typeof rankHistoryQuery>;
export type StoredCompetitiveRequest = z.output<
  typeof storedCompetitiveRequest
>;
