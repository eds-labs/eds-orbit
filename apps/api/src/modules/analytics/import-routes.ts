import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_READ, ANALYTICS_MANAGE } from "./permissions.ts";
import {
  previewAnalyticsImport,
  listAnalyticsImportSources,
  createAnalyticsImport,
  listAnalyticsImports,
  readAnalyticsImport,
  retryAnalyticsImport,
  readAnalyticsHistory,
} from "./imports.ts";
const base = "/api/projects/:projectId/analytics/sites/:siteId",
  params = z.object({
    projectId: z.uuid(),
    siteId: z.uuid(),
    importId: z.uuid().optional(),
  });
export const analyticsImportRoutes: RoutesContribution = ({ app, auth }) => {
  const run = async (req: Parameters<typeof scopeFor>[1], write = false) => {
    const p = params.parse(req.params);
    return {
      ...p,
      scope: await scopeFor(
        auth,
        req,
        p.projectId,
        write ? ANALYTICS_MANAGE : ANALYTICS_READ,
      ),
    };
  };
  const limits = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };
  app.get(base + "/imports/sources", limits, async (req, reply) => {
    const p = await run(req, true);
    reply.header("cache-control", "no-store");
    return listAnalyticsImportSources(p.scope, p.siteId);
  });
  app.post(base + "/imports/preview", limits, async (req, reply) => {
    const p = await run(req, true);
    reply.header("cache-control", "no-store");
    return previewAnalyticsImport(p.scope, p.siteId, req.body);
  });
  app.post(base + "/imports", limits, async (req, reply) => {
    const p = await run(req, true);
    reply.header("cache-control", "no-store");
    return reply
      .code(202)
      .send(await createAnalyticsImport(p.scope, p.siteId, req.body));
  });
  app.get(base + "/imports", limits, async (req, reply) => {
    const p = await run(req);
    reply.header("cache-control", "no-store");
    return listAnalyticsImports(p.scope, p.siteId);
  });
  app.get(base + "/imports/:importId", limits, async (req, reply) => {
    const p = await run(req);
    reply.header("cache-control", "no-store");
    return readAnalyticsImport(p.scope, p.siteId, p.importId!);
  });
  app.post(base + "/imports/:importId/retry", limits, async (req, reply) => {
    const p = await run(req, true);
    reply.header("cache-control", "no-store");
    return retryAnalyticsImport(p.scope, p.siteId, p.importId!, req.body);
  });
  app.get(base + "/history", limits, async (req, reply) => {
    const p = await run(req);
    reply.header("cache-control", "no-store");
    return readAnalyticsHistory(p.scope, p.siteId, req.query);
  });
};
