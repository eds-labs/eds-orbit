import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import { dataQualityQuery, readAnalyticsDataQuality } from "./data-quality.ts";
import { dataQualityResponseSchema } from "./assessment-schema.ts";
import { readAnalyticsReport } from "./reports.ts";
import {
  analyticsMetricDefinition,
  analyticsRealtimeQuery,
} from "./report-contract.ts";
const params = z.object({ projectId: z.uuid(), siteId: z.uuid() });
const BASE = "/api/projects/:projectId/analytics/sites/:siteId";
const metricDefinition = {
  type: "string",
  enum: analyticsMetricDefinition.options,
  description:
    "Choose v2 browser observations explicitly. The default is orbit-native-v1.",
};
const nullableNumber = { type: "number", nullable: true };
const reportSchema = {
  querystring: { type: "object", properties: { metricDefinition } },
  response: {
    200: {
      type: "object",
      required: ["metricDefinition", "metrics"],
      additionalProperties: true,
      properties: {
        metricDefinition,
        metrics: {
          type: "object",
          additionalProperties: true,
          properties: {
            pageviewsPerSession: nullableNumber,
            sessionsWithPageviews: nullableNumber,
            eventOnlySessions: nullableNumber,
            averageLastPageDwellSeconds: {
              ...nullableNumber,
              description: "Always null. Terminal page dwell is not measured.",
            },
          },
        },
      },
    },
  },
};
export const analyticsReportRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    `${BASE}/data-quality`,
    {
      config: {
        rateLimit: { max: 60, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: {
        querystring: z.toJSONSchema(dataQualityQuery, {
          target: "draft-7",
          io: "input",
        }),
        response: { 200: dataQualityResponseSchema },
      },
    },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsDataQuality(scope, siteId, req.query);
    },
  );
  app.get(
    `${BASE}/report`,
    {
      config: {
        rateLimit: { max: 60, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: reportSchema,
    },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsReport(scope, siteId, req.query);
    },
  );
  app.get(
    `${BASE}/realtime`,
    {
      config: {
        rateLimit: { max: 60, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: reportSchema,
    },
    async (req, reply) => {
      const { projectId, siteId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, ANALYTICS_READ);
      reply.header("cache-control", "no-store");
      return readAnalyticsReport(
        scope,
        siteId,
        analyticsRealtimeQuery.parse(req.query),
        true,
      );
    },
  );
};
