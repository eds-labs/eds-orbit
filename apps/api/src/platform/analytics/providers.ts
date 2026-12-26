import { attributionResponseRef } from "./attribution-http-schema.ts";
import { z } from "zod";
import {
  attributionDimensions,
  attributionModels,
  type AnalyticsSiteAttributionReport,
} from "../../../../../packages/module-contracts/src/analytics-attribution.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import { registeredWebsiteAnalytics } from "../modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import {
  conversionFilters,
  conversionV2,
  type ConversionSelection,
  type ConversionV2Breakdown,
} from "../../../../../packages/analytics-store/src/conversion-report-v2.ts";

/** A public native site identity never substitutes for a Matomo connection grant. */
export const websiteAnalyticsBinding = z.discriminatedUnion("provider", [
  z.strictObject({
    provider: z.literal("native"),
    siteId: z.uuid().transform((v) => v.toLowerCase()),
    conversionDefinition: z.literal(conversionV2).optional(),
  }),
  z.strictObject({
    provider: z.literal("matomo"),
    connectionId: z.uuid().transform((v) => v.toLowerCase()),
    siteId: z.string().regex(/^[1-9]\d{0,9}$/),
  }),
]);
export type WebsiteAnalyticsBinding = z.infer<typeof websiteAnalyticsBinding>;
const label = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[^\p{C}]+$/u);
export const attributionSelection = {
  campaignId: z.uuid().optional(),
  attributionModel: z.enum(attributionModels).optional(),
  attributionDimension: z.enum(attributionDimensions).optional(),
  macroGoalId: z.uuid().optional(),
};
export const websiteAttributionSchema = {
  querystring: {
    type: "object",
    properties: {
      campaignId: { type: "string", format: "uuid" },
      attributionModel: { type: "string", enum: attributionModels },
      attributionDimension: { type: "string", enum: attributionDimensions },
      macroGoalId: { type: "string", format: "uuid" },
    },
  },
  response: {
    200: {
      type: "object",
      additionalProperties: true,
      properties: {
        attribution: attributionResponseRef,
      },
    },
  },
};

export type AttributionSelection = z.output<
  z.ZodObject<typeof attributionSelection>
>;
export function hasAttributionSelection(query: AttributionSelection) {
  return Boolean(
    query.campaignId ||
    query.attributionModel ||
    query.attributionDimension ||
    query.macroGoalId,
  );
}
export const websiteAnalyticsQuery = z
  .strictObject({
    provider: z.enum(["native", "matomo"]),
    siteId: z.string(),
    connectionId: z.uuid().optional(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    campaign: label.optional(),
    ...conversionFilters,
    ...attributionSelection,
    goalId: z.uuid().optional(),
    goalRevision: z.coerce.number().int().positive().optional(),
    page: z.string().url().max(2048).optional(),
    dimension: z
      .enum(["date", "page", "entry", "source", "campaign", "event"])
      .default("campaign"),
  })
  .superRefine((v, ctx) => {
    const days = (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86400000;
    if (days < 0 || days >= 366)
      ctx.addIssue({ code: "custom", message: "ANALYTICS_DATE_RANGE_INVALID" });
    const b = websiteAnalyticsBinding.safeParse({
      provider: v.provider,
      siteId: v.siteId,
      ...(v.connectionId ? { connectionId: v.connectionId } : {}),
    });
    if (!b.success)
      ctx.addIssue({ code: "custom", message: "ANALYTICS_BINDING_INVALID" });
    if (
      hasAttributionSelection(v) &&
      (v.provider !== "native" ||
        v.campaign ||
        v.conversionClass ||
        v.conversionSource ||
        v.outcomeKind ||
        v.goalId ||
        v.goalRevision)
    )
      ctx.addIssue({
        code: "custom",
        message: "NATIVE_ATTRIBUTION_SELECTION_REQUIRED",
      });
    if (v.provider === "matomo" && v.conversionDefinition)
      ctx.addIssue({
        code: "custom",
        message: "NATIVE_CONVERSION_DEFINITION_REQUIRED",
      });
    if (
      !v.conversionDefinition &&
      (v.conversionClass ||
        v.conversionSource ||
        v.outcomeKind ||
        v.goalId ||
        v.goalRevision)
    )
      ctx.addIssue({
        code: "custom",
        message: "CONVERSION_DEFINITION_REQUIRED",
      });
    if (v.page) {
      const u = new URL(v.page);
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        ctx.addIssue({
          code: "custom",
          message: "SANITIZED_HTTP_URL_REQUIRED",
        });
    }
  });
export type WebsiteAnalyticsRequest = ConversionSelection &
  AttributionSelection & {
    startDate: string;
    endDate: string;
    campaign?: string;
    page?: string;
    dimension?: "date" | "page" | "entry" | "source" | "campaign" | "event";
    source?: string;
    includeCampaignCosts?: boolean;
  };
export type CampaignEfficiency = {
  costMicros: number | null;
  currency: string | null;
  cpcMicros: number | null;
  cpaMicros: number | null;
  roas: number | null;
  reasons: string[];
};
export type WebsiteAnalyticsResult = {
  source: "orbit-native" | "matomo";
  metricDefinition: string;
  conversionDefinition?: typeof conversionV2;
  attribution?: AnalyticsSiteAttributionReport;
  performance?: CampaignEfficiency;
  conversionBreakdown?: ConversionV2Breakdown;
  conversionSelection?: {
    goalId?: string;
    goalRevision?: number;
    kind?: ConversionSelection["outcomeKind"];
    classification?: ConversionSelection["conversionClass"];
    attributionComplete: boolean;
  };
  binding: WebsiteAnalyticsBinding;
  period: {
    startDate: string;
    endDate: string;
    timezone: string | null;
    start?: string;
    end?: string;
  };
  dataThrough: string | null;
  quality: {
    status: "empty" | "partial" | "observed" | "unavailable";
    reasons: string[];
    missingDays: string[];
  };
  metrics: {
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    conversions: number | null;
    convertedSessions: number | null;
    revenue: Array<{ currency: string; revenueMicros: number }> | null;
  };
  rows: Array<{
    key: string;
    label: string;
    pageviews: number | null;
    sessions: number | null;
    visitors: number | null;
    events: number | null;
  }>;
};
export type WebsiteAnalyticsProvider = {
  canRead(
    tx: DbTx,
    scope: Scope,
    binding: WebsiteAnalyticsBinding,
  ): Promise<boolean>;
  read(
    scope: Scope,
    binding: WebsiteAnalyticsBinding,
    request: WebsiteAnalyticsRequest,
  ): Promise<WebsiteAnalyticsResult>;
};
export async function canReadWebsiteAnalytics(
  tx: DbTx,
  scope: Scope,
  binding: WebsiteAnalyticsBinding,
) {
  const parsed = websiteAnalyticsBinding.parse(binding);
  return (
    (await registeredWebsiteAnalytics(parsed.provider)?.canRead(
      tx,
      scope,
      parsed,
    )) ?? false
  );
}
export async function readWebsiteAnalytics(
  scope: Scope,
  binding: WebsiteAnalyticsBinding,
  request: WebsiteAnalyticsRequest,
) {
  const parsed = websiteAnalyticsBinding.parse(binding);
  const provider = registeredWebsiteAnalytics(parsed.provider);
  if (
    !provider ||
    !(await scoped(scope.workspaceId, scope.projectId, (tx) =>
      provider.canRead(tx, scope, parsed),
    ))
  )
    throw new DomainError("ANALYTICS_PROVIDER_ACCESS_DENIED", 403);
  const selection =
    parsed.provider === "native" && parsed.conversionDefinition
      ? { ...request, conversionDefinition: parsed.conversionDefinition }
      : request;
  const result = await provider.read(scope, parsed, selection);
  if (
    !(await scoped(scope.workspaceId, scope.projectId, (tx) =>
      provider.canRead(tx, scope, parsed),
    ))
  )
    throw new DomainError("ANALYTICS_PROVIDER_ACCESS_REVOKED", 403);
  return result;
}
export function queryBinding(q: z.output<typeof websiteAnalyticsQuery>) {
  return websiteAnalyticsBinding.parse({
    provider: q.provider,
    siteId: q.siteId,
    ...(q.connectionId ? { connectionId: q.connectionId } : {}),
    ...(q.conversionDefinition
      ? { conversionDefinition: q.conversionDefinition }
      : {}),
  });
}
/** Extension vocabulary only: owning domains decide whether and when their event occurs. */
export const analyticsBusinessEvent = z
  .strictObject({
    eventId: z.uuid(),
    type: z.enum([
      "lead_created",
      "registration",
      "order_created",
      "payment_completed",
      "subscription",
      "cart_abandoned",
    ]),
    occurredAt: z.iso.datetime(),
    goalId: z.uuid(),
    goalRevision: z.int().positive(),
    amountMinor: z.int().nonnegative().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .refine(
    (v) => (v.amountMinor === undefined) === (v.currency === undefined),
    "VALUE_AND_CURRENCY_REQUIRED_TOGETHER",
  );
