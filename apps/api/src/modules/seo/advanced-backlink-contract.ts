import { z } from "zod";

export const backlinkMode = z.enum(["links", "domains", "history", "gap"]);
export const backlinkState = z.enum(["all", "new", "lost"]);
export const backlinkCapability = "backlinkIntelligence";
export const maxBacklinkRows = 100;
export const maxBacklinkHistoryDays = 180;

export const backlinkRequest = z
  .object({
    mode: backlinkMode,
    competitorId: z.uuid().optional(),
    page: z.string().max(2048).optional(),
    state: backlinkState.optional(),
    days: z.union([z.literal(30), z.literal(90), z.literal(180)]).optional(),
    endDate: z.iso.date().optional(),
    limit: z.number().int().min(1).max(maxBacklinkRows).optional(),
  })
  .strict()
  .refine(
    ({ mode, competitorId, page, state, days, endDate, limit }) =>
      (mode !== "gap" || Boolean(competitorId)) &&
      (!page || (!competitorId && (mode === "links" || mode === "domains"))) &&
      (state === undefined || state === "all" || mode === "links") &&
      ((days === undefined && endDate === undefined) || mode === "history") &&
      (limit === undefined || mode !== "history"),
    "Invalid backlink research filters",
  );
export type BacklinkRequest = z.infer<typeof backlinkRequest>;

export const backlinkSavedQuery = z
  .object({
    mode: backlinkMode.optional(),
    competitorId: z.uuid().optional(),
    state: backlinkState.optional(),
    limit: z.coerce.number().int().min(1).max(15).default(8),
    offset: z.coerce.number().int().min(0).max(10_000).default(0),
  })
  .strict();

const count = z.number().int().nonnegative().nullable();
const rank = z.number().int().nonnegative().max(1000).nullable();
const spamScore = z.number().nonnegative().max(100).nullable();
const domain = z
  .string()
  .max(253)
  .regex(/^[a-z0-9.-]+$/);
const url = z
  .string()
  .max(2048)
  .refine((value) => {
    const parsed = URL.parse(value);
    return Boolean(
      parsed &&
      ["http:", "https:"].includes(parsed.protocol) &&
      domain.safeParse(parsed.hostname).success &&
      /[a-z]$/.test(parsed.hostname) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      !/\p{C}/u.test(value),
    );
  });
const dateTime = z.iso.datetime().nullable();
const link = z.object({
  sourceUrl: url,
  targetUrl: url,
  sourceDomain: domain,
  anchor: z.string().max(240).nullable(),
  attributes: z.array(z.string().max(40)).max(12),
  doFollow: z.boolean().nullable(),
  isNew: z.boolean().nullable(),
  isLost: z.boolean().nullable(),
  isBroken: z.boolean().nullable(),
  firstSeen: dateTime,
  lastSeen: dateTime,
  rank,
  sourceDomainRank: rank,
  spamScore,
  targetStatus: z.number().int().min(100).max(599).nullable(),
});
const referringDomain = z.object({
  domain,
  backlinks: count,
  rank,
  spamScore,
  firstSeen: dateTime,
  lostAt: dateTime,
});
const historyPoint = z.object({
  date: z.iso.date(),
  backlinks: count,
  referringDomains: count,
  newBacklinks: count,
  lostBacklinks: count,
  newReferringDomains: count,
  lostReferringDomains: count,
});
const opportunity = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  kind: z.enum(["reclaim", "review_target", "partner"]),
  priority: z.enum(["high", "medium", "low"]),
  domain,
  sourceUrl: url.nullable(),
  targetUrl: url.nullable(),
  evidence: z.enum([
    "provider_lost_link",
    "provider_broken_target",
    "provider_competitor_gap",
  ]),
});
const period = z.object({ from: z.iso.date(), to: z.iso.date() });

export const backlinkResult = z.object({
  kind: z.literal("backlinks"),
  mode: backlinkMode,
  scope: z.enum(["domain", "page"]),
  domain,
  target: z.union([domain, url]),
  competitor: domain.nullable(),
  state: backlinkState,
  source: z.literal("dataforseo"),
  observedAt: z.iso.datetime(),
  period: period.nullable(),
  totalCount: count,
  returnedCount: z
    .number()
    .int()
    .nonnegative()
    .max(maxBacklinkHistoryDays + 1),
  droppedCount: z
    .number()
    .int()
    .nonnegative()
    .max(maxBacklinkHistoryDays + 1),
  coverage: z.enum(["bounded", "complete", "no_data"]),
  qualityMetrics: z.object({
    rank: z.literal("dataforseo_rank_0_1000"),
    spamScore: z.literal("dataforseo_estimated_spam_0_100"),
  }),
  links: z.array(link).max(maxBacklinkRows),
  domains: z.array(referringDomain).max(maxBacklinkRows),
  history: z.array(historyPoint).max(maxBacklinkHistoryDays + 1),
  opportunities: z.array(opportunity).max(24),
});
export type BacklinkResult = z.infer<typeof backlinkResult>;

export type BacklinkProviderInput = {
  mode: BacklinkRequest["mode"];
  domain: string;
  target: string;
  competitor: string | null;
  scope: "domain" | "page";
  state: "all" | "new" | "lost";
  limit: number;
  period: { from: string; to: string } | null;
};
