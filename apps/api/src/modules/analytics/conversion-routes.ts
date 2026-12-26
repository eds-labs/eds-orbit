import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  businessOutcomeKinds,
  conversionGoalCategories,
} from "../../../../../packages/module-contracts/src/analytics-conversions.ts";
import {
  conversionClasses,
  conversionSources,
  conversionV2,
} from "../../../../../packages/analytics-store/src/conversion-report-v2.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import {
  readAnalyticsConversionConfig,
  changeAnalyticsConversionConfig,
} from "./service.ts";
import {
  readAnalyticsConversions,
  readAnalyticsFunnels,
  readAnalyticsGoals,
} from "./conversion-reports.ts";
const params = z.object({ projectId: z.uuid(), siteId: z.uuid() });
const base = "/api/projects/:projectId/analytics/sites/:siteId";
const exactAmounts = {
  type: "array",
  items: {
    type: "object",
    required: ["currency", "amountMinor", "minorUnitExponent"],
    properties: {
      currency: { type: "string" },
      amountMinor: { type: "string", pattern: "^[0-9]+$" },
      minorUnitExponent: { type: "integer" },
    },
  },
};
const nullableCount = { type: "integer", nullable: true };
const measurement = {
  type: "object",
  properties: {
    outcomes: nullableCount,
    goalMatches: nullableCount,
    convertedSessions: nullableCount,
    eligibleSessions: nullableCount,
    conversionRate: { type: "number", nullable: true },
    unattributedConfirmedOutcomes: nullableCount,
    outsideCohortConfirmedOutcomes: nullableCount,
  },
};
const classMeasurement = {
  type: "object",
  properties: { micro: measurement, macro: measurement, legacy: measurement },
};
const values = {
  grossPaidByCurrency: exactAmounts,
  orderValueByCurrency: exactAmounts,
};
const conversionDefinition = { type: "string", enum: [conversionV2] };
const conversionSchema = {
  querystring: {
    type: "object",
    properties: {
      conversionDefinition,
      conversionClass: { type: "string", enum: [...conversionClasses] },
      conversionSource: { type: "string", enum: [...conversionSources] },
      outcomeKind: { type: "string", enum: [...businessOutcomeKinds] },
      goalId: { type: "string", format: "uuid" },
      goalRevision: { type: "integer", minimum: 1 },
    },
  },
  response: {
    200: {
      type: "object",
      additionalProperties: true,
      properties: {
        conversionDefinition,
        conversionBreakdown: {
          type: "object",
          additionalProperties: true,
          properties: {
            outcomes: nullableCount,
            goalMatches: nullableCount,
            unattributedConfirmedOutcomes: nullableCount,
            outsideCohortConfirmedOutcomes: nullableCount,
            byClass: classMeasurement,
            byCategory: {
              type: "object",
              properties: Object.fromEntries(
                conversionGoalCategories.map((category) => [
                  category,
                  classMeasurement,
                ]),
              ),
            },
            confirmedAttributionComplete: { type: "boolean" },
            bySource: {
              type: "object",
              properties: {
                browser_observed: nullableCount,
                server_observed: nullableCount,
                server_confirmed: nullableCount,
              },
            },
            ...values,
          },
        },
      },
    },
  },
};
export const analyticsConversionRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(`${base}/conversion-config`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
    reply.header("cache-control", "no-store");
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      readAnalyticsConversionConfig(tx, scope, siteId),
    );
  });
  app.put(`${base}/conversion-config`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_MANAGE);
    reply.header("cache-control", "no-store");
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      changeAnalyticsConversionConfig(tx, scope, siteId, req.body),
    );
  });
  for (const [path, read] of [
    ["conversions", readAnalyticsConversions],
    ["funnels", readAnalyticsFunnels],
  ] as const)
    app.get(
      `${base}/${path}`,
      {
        config: {
          rateLimit: { max: 60, timeWindow: "1 minute" },
          ...(path === "conversions" && {
            openApiResponse: "declared" as const,
          }),
        },
        ...(path === "conversions" && { schema: conversionSchema }),
      },
      async (req, reply) => {
        const { projectId, siteId } = params.parse(req.params);
        const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
        reply.header("cache-control", "no-store");
        return read(scope, siteId, req.query);
      },
    );
  app.get(`${base}/goals`, async (req, reply) => {
    const { projectId, siteId } = params.parse(req.params);
    const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
    z.strictObject({}).parse(req.query);
    reply.header("cache-control", "no-store");
    return readAnalyticsGoals(scope, siteId);
  });
};
