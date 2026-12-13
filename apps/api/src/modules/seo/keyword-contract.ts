import { z } from "zod";

export const keywordStage = z.enum(["discovered", "selected", "tracked"]);
export const keywordIntent = z.enum([
  "informational",
  "navigational",
  "commercial",
  "transactional",
]);
const keywordText = z
  .string()
  .normalize("NFKC")
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !/[\p{Cc}]/u.test(value));
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/);
const language = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,3}(?:-[a-z]{2})?$/);
const webUrl = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  });
const strategy = z
  .object({
    market: z.string().trim().min(1).max(80).nullable(),
    stage: keywordStage,
    clusterId: z.uuid().nullable(),
    landingPages: z
      .array(
        z
          .object({
            url: webUrl,
            role: z.enum(["primary", "secondary"]),
          })
          .strict(),
      )
      .max(20),
    intent: keywordIntent.nullable(),
    businessRelevance: z.number().int().min(1).max(5).nullable(),
    priority: z.number().int().min(1).max(5).nullable(),
    targetPosition: z.number().int().min(1).max(100).nullable(),
    status: z.enum(["active", "archived"]),
    tags: z.array(z.string().trim().min(1).max(50)).max(25),
  })
  .strict();
export const keywordEntry = strategy.extend({
  keyword: keywordText,
  country,
  language,
  market: strategy.shape.market.default(null),
  stage: keywordStage.default("selected"),
  clusterId: strategy.shape.clusterId.default(null),
  landingPages: strategy.shape.landingPages.default([]),
  intent: strategy.shape.intent.default(null),
  businessRelevance: strategy.shape.businessRelevance.default(null),
  priority: strategy.shape.priority.default(null),
  targetPosition: strategy.shape.targetPosition.default(null),
  status: strategy.shape.status.default("active"),
  tags: strategy.shape.tags.default([]),
});
export const keywordPatch = strategy.partial();
export const keywordBulkInput = z
  .object({
    ids: z.array(z.uuid()).min(1).max(100),
    patch: keywordPatch,
  })
  .strict();
export const keywordClusterInput = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1).max(100),
    parentId: z.uuid().nullable().optional(),
  })
  .strict();
export const keywordSorts = [
  "keyword",
  "country",
  "language",
  "market",
  "stage",
  "status",
  "intent",
  "businessRelevance",
  "priority",
  "targetPosition",
  "searchVolume",
  "cpcUsd",
  "adsCompetition",
  "organicDifficulty",
  "opportunity",
  "updatedAt",
] as const;
export const keywordListQuery = z
  .object({
    query: z.string().trim().max(160).optional(),
    stage: keywordStage.optional(),
    clusterId: z.uuid().optional(),
    status: z.enum(["active", "archived"]).optional(),
    favorite: z
      .union([
        z.boolean(),
        z.enum(["true", "false"]).transform((v) => v === "true"),
      ])
      .optional(),
    sort: z.enum(keywordSorts).default("keyword"),
    direction: z.enum(["asc", "desc"]).default("asc"),
    limit: z.coerce.number().int().min(1).max(100).default(30),
    offset: z.coerce.number().int().min(0).max(10_000).default(0),
  })
  .strict();
export const keywordResearchInput = z
  .object({
    capability: z
      .enum(["keywordResearch", "keywordMetrics", "keywordTrends"])
      .default("keywordResearch"),
    country,
    language,
    limit: z.number().int().min(1).max(100).default(30),
    source: z.discriminatedUnion("type", [
      z
        .object({
          type: z.literal("keywords"),
          keywords: z.array(keywordText).min(1).max(20),
        })
        .strict(),
      z
        .object({
          type: z.literal("domain"),
          domain: z
            .string()
            .trim()
            .toLowerCase()
            .min(3)
            .max(253)
            .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
        })
        .strict(),
      z.object({ type: z.literal("url"), url: webUrl }).strict(),
      z.object({ type: z.literal("searchConsole") }).strict(),
    ]),
    idempotencyKey: z.uuid().optional(),
  })
  .strict();
export const keywordAdoptInput = z
  .object({
    keywords: z.array(keywordText).min(1).max(100),
    stage: keywordStage.optional(),
  })
  .strict();
export const budgetInput = z
  .object({
    level: z.enum(["organization", "project", "website"]),
    limitMicros: z.number().int().min(0).max(1_000_000_000_000).nullable(),
  })
  .strict();
export const providerInput = z
  .object({
    enabled: z.boolean(),
    login: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(1).max(512).optional(),
  })
  .strict()
  .refine((input) => Boolean(input.login) === Boolean(input.password));

export type KeywordEntry = z.infer<typeof keywordEntry>;
export type KeywordPatch = z.infer<typeof keywordPatch>;
export type KeywordQuery = z.infer<typeof keywordListQuery>;
export type KeywordResearchInput = z.infer<typeof keywordResearchInput>;
export type KeywordAdoptInput = z.infer<typeof keywordAdoptInput>;
export type KeywordClusterInput = z.infer<typeof keywordClusterInput>;
export type KeywordBulkInput = z.infer<typeof keywordBulkInput>;
export type SeoBudgetInput = z.infer<typeof budgetInput>;
export type KeywordProviderInput = z.infer<typeof providerInput>;
