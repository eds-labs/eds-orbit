import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ } from "./permissions.ts";
import {
  listSavedMatomoDatasets,
  readSavedMatomoReports,
} from "./saved-matomo.ts";
import { readProviderComparison } from "./provider-comparison.ts";
import {
  matomoDatasetsResponseSchema,
  matomoReportsResponseSchema,
  providerComparisonResponseSchema,
} from "./assessment-schema.ts";

const params = z.strictObject({ projectId: z.uuid(), siteId: z.uuid() });
const queryFields = {
  datasetKind: { type: "string", enum: ["transfer", "marketing"] },
  importId: { type: "string", format: "uuid" },
  connectionId: { type: "string", format: "uuid" },
  externalSiteId: { type: "string" },
  timezone: { type: "string" },
  startDate: { type: "string", format: "date" },
  endDate: { type: "string", format: "date" },
  segment: { type: "string", enum: ["all", "organic_search"] },
};
const base = "/api/projects/:projectId/analytics/sites/:siteId";
const handlers = [
  [
    "matomo-reports/datasets",
    { type: "object", properties: {} },
    matomoDatasetsResponseSchema,
    (
      scope: Parameters<typeof listSavedMatomoDatasets>[0],
      site: string,
      input: unknown,
    ) => {
      z.strictObject({}).parse(input);
      return listSavedMatomoDatasets(scope, site);
    },
  ],
  [
    "matomo-reports",
    {
      type: "object",
      properties: {
        ...queryFields,
        reportMethod: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0 },
      },
    },
    matomoReportsResponseSchema,
    readSavedMatomoReports,
  ],
  [
    "provider-comparison",
    {
      type: "object",
      properties: {
        ...queryFields,
        metricDefinition: {
          type: "string",
          enum: ["orbit-native-v1", "orbit-native-v2"],
        },
      },
    },
    providerComparisonResponseSchema,
    readProviderComparison,
  ],
] as const;

export const analyticsAssessmentRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  for (const [suffix, querystring, response, read] of handlers) {
    app.get(
      `${base}/${suffix}`,
      {
        config: {
          rateLimit: { max: 30, timeWindow: "1 minute" },
          openApiResponse: "declared",
        },
        schema: { querystring, response: { 200: response } },
      },
      async (request, reply) => {
        const { projectId, siteId } = params.parse(request.params);
        const scope = await scopeFor(auth, request, projectId, ANALYTICS_READ);
        reply.header("cache-control", "no-store");
        return read(scope, siteId, request.query);
      },
    );
  }
};
