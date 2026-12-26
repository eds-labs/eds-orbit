import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { ANALYTICS_MANAGE, ANALYTICS_READ } from "./permissions.ts";
import { acceptanceFingerprint } from "./production-acceptance-contract.ts";
import {
  configureProductionAcceptance,
  readProductionAcceptance,
  reconcileProductionAcceptance,
  runProductionAcceptance,
} from "./production-acceptance.ts";

const path =
  "/api/projects/:projectId/analytics/sites/:siteId/production-acceptance";
const params = z.strictObject({ projectId: z.uuid(), siteId: z.uuid() });
const readQuery = z.strictObject({
  fingerprint: acceptanceFingerprint.optional(),
});
const config = { rateLimit: { max: 10, timeWindow: "1 minute" } };

export const analyticsProductionAcceptanceRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(path, { config }, async (request, reply) => {
    const { projectId, siteId } = params.parse(request.params);
    const { fingerprint } = readQuery.parse(request.query);
    const scope = await scopeFor(auth, request, projectId, ANALYTICS_READ);
    reply.header("cache-control", "no-store");
    return readProductionAcceptance(scope, siteId, fingerprint);
  });
  app.put(path, { config }, async (request, reply) => {
    const { projectId, siteId } = params.parse(request.params);
    const scope = await scopeFor(auth, request, projectId, ANALYTICS_MANAGE);
    reply.header("cache-control", "no-store");
    return configureProductionAcceptance(scope, siteId, request.body);
  });
  app.post(`${path}/reconciliation`, { config }, async (request, reply) => {
    const { projectId, siteId } = params.parse(request.params);
    const scope = await scopeFor(auth, request, projectId, ANALYTICS_MANAGE);
    reply.header("cache-control", "no-store");
    return reconcileProductionAcceptance(scope, siteId, request.body);
  });
  app.post(`${path}/run`, { config }, async (request, reply) => {
    const { projectId, siteId } = params.parse(request.params);
    const scope = await scopeFor(auth, request, projectId, ANALYTICS_MANAGE);
    reply.header("cache-control", "no-store");
    return { run: await runProductionAcceptance(scope, siteId) };
  });
};
