import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SeoKeywordCredentials,
  SeoProviderCost,
} from "./provider/capabilities.ts";

export const advancedSeoCapabilities = [
  "backlinkIntelligence",
  "aiSearchVisibility",
] as const;
export const advancedSeoCapability = z.enum(advancedSeoCapabilities);
export type AdvancedSeoCapability = z.output<typeof advancedSeoCapability>;

export type AdvancedProviderPort = {
  capability: AdvancedSeoCapability;
  pricingVersion: string;
  prepare(
    tx: DbTx,
    scope: Scope,
    websiteId: string,
    input: unknown,
  ): Promise<{
    normalized: Prisma.InputJsonValue;
    estimateMicros: number;
    execute(
      credentials: SeoKeywordCredentials,
      researchId: string,
    ): Promise<{
      receipt: SeoProviderCost;
      data: Prisma.InputJsonValue;
    }>;
  }>;
};

export const advancedQuoteInput = z.strictObject({
  capability: advancedSeoCapability,
  input: z.record(z.string(), z.json()),
});
export const advancedPaidInput = advancedQuoteInput.extend({
  approvedEstimateMicros: z.int().positive().max(1_000_000),
  quoteBinding: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.uuid(),
});
export const advancedListQuery = z.strictObject({
  capability: advancedSeoCapability.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type AdvancedQuoteInput = z.output<typeof advancedQuoteInput>;
export type AdvancedPaidInput = z.output<typeof advancedPaidInput>;

export const advancedSeoMetrics = [
  "referring_domains",
  "ai_citation_share",
] as const;
export type AdvancedSeoMetric = (typeof advancedSeoMetrics)[number];

export function isAdvancedSeoMetric(value: string): value is AdvancedSeoMetric {
  return (advancedSeoMetrics as readonly string[]).includes(value);
}
