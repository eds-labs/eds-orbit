import { analyticsAttributionRoutes } from "./attribution.ts";
import { analyticsCampaignRoutes } from "./campaign-routes.ts";
import { analyticsAssessmentRoutes } from "./assessment-routes.ts";
import { analyticsComparisonRoutes } from "./comparison-routes.ts";
import { analyticsProductionAcceptanceRoutes } from "./production-acceptance-routes.ts";
import { analyticsImportRoutes } from "./import-routes.ts";
import { analyticsConversionRoutes } from "./conversion-routes.ts";
import { siteTrafficSelection } from "./contract.ts";
import { analyticsReportRoutes } from "./report-routes.ts";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { entity } from "../../shared.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import {
  readSites,
  createSite,
  changeSite,
  changeCredential,
  publicSite,
  SITE_KIND,
} from "./service.ts";
const BASE = "/api/projects/:projectId/analytics";
const project = z.object({ projectId: z.uuid() });
const siteParams = project.extend({ siteId: z.uuid() });
const sitesQuery = z.strictObject({
  trafficClass: siteTrafficSelection.optional(),
});
export const analyticsRoutes: RoutesContribution = (context) => {
  analyticsImportRoutes(context);
  analyticsCampaignRoutes(context);
  analyticsAttributionRoutes(context);
  analyticsComparisonRoutes(context);
  analyticsProductionAcceptanceRoutes(context);
  analyticsReportRoutes(context);
  analyticsAssessmentRoutes(context);
  analyticsConversionRoutes(context);
  const { app, auth } = context;
  const getScope = (req: Parameters<typeof scopeFor>[1], write = false) =>
    scopeFor(
      auth,
      req,
      project.parse(req.params).projectId,
      write ? ANALYTICS_MANAGE : ANALYTICS_READ,
    );
  app.get(
    `${BASE}/sites`,
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            trafficClass: {
              type: "string",
              enum: [...siteTrafficSelection.options],
            },
          },
        },
      },
    },
    async (req) => {
      const { trafficClass } = sitesQuery.parse(req.query);
      const scope = await getScope(req);
      return scoped(scope.workspaceId, scope.projectId, async (tx) => ({
        sites: await readSites(tx, scope, trafficClass),
        canManage: can(moduleScope(scope, "analytics"), ANALYTICS_MANAGE),
        collectorUrl: loadConfig().ANALYTICS_PUBLIC_COLLECTOR_URL ?? null,
      }));
    },
  );
  app.post(`${BASE}/sites`, async (req, reply) => {
    const scope = await getScope(req, true);
    const site = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      createSite(tx, scope, req.body),
    );
    return reply.code(201).send(site);
  });
  app.patch(`${BASE}/sites/:siteId`, async (req) => {
    const scope = await getScope(req, true);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      changeSite(tx, scope, siteParams.parse(req.params).siteId, req.body),
    );
  });
  app.get(`${BASE}/sites/:siteId/tracking-code`, async (req) => {
    const scope = await getScope(req);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
      const site = publicSite(
        await entity(tx, scope, SITE_KIND, siteParams.parse(req.params).siteId),
      );
      const config = loadConfig();
      return {
        trackingId: site.trackingId,
        collectorUrl: config.ANALYTICS_PUBLIC_COLLECTOR_URL ?? null,
        sdkUrl: config.ANALYTICS_PUBLIC_SDK_URL ?? null,
        consentRequired: site.consentRequired,
        trafficClass: site.trafficClass,
        testKind: site.testKind,
        example: JSON.stringify(
          {
            trackingId: site.trackingId,
            endpoint: config.ANALYTICS_PUBLIC_COLLECTOR_URL ?? null,
            consent: false,
          },
          null,
          2,
        ),
      };
    });
  });
  app.post(
    `${BASE}/sites/:siteId/server-credential`,
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const scope = await getScope(req, true);
      reply.header("cache-control", "no-store");
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        changeCredential(
          tx,
          scope,
          siteParams.parse(req.params).siteId,
          req.body,
        ),
      );
    },
  );
  app.delete(`${BASE}/sites/:siteId/server-credential`, async (req) => {
    const scope = await getScope(req, true);
    return scoped(scope.workspaceId, scope.projectId, (tx) =>
      changeCredential(
        tx,
        scope,
        siteParams.parse(req.params).siteId,
        req.body,
        true,
      ),
    );
  });
};
