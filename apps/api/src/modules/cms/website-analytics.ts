import { z } from "zod";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  websiteAnalyticsQuery,
  websiteAttributionSchema,
  queryBinding,
} from "../../platform/analytics/providers.ts";
import {
  currentAnalyticsConsumer,
  readModuleWebsiteAnalytics,
} from "../../platform/analytics/consumer.ts";
import { CMS_READ } from "./permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { liveRows, pathOf, LIVE_PUBLICATION } from "./delivery/live.ts";
import { absoluteUrl } from "./types/routes.ts";

export async function publishedAnalyticsPage(
  tx: DbTx,
  scope: Scope,
  entryId: string,
  cmsSiteId?: string,
) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const entry = await tx.cmsEntry.findFirst({
    where: { ...tenant, id: entryId, archivedAt: null },
  });
  if (!entry) throw new DomainError("CMS_ENTRY_NOT_FOUND", 404);
  if (!entry.publishedRevisionId)
    throw new DomainError("CMS_ANALYTICS_ENTRY_NOT_PUBLISHED", 409);
  const publications = await tx.cmsPublication.findMany({
    where: {
      ...tenant,
      entryId,
      revisionId: entry.publishedRevisionId,
      status: { in: [...LIVE_PUBLICATION] },
      ...(cmsSiteId ? { siteId: cmsSiteId } : {}),
    },
    distinct: ["siteId"],
    select: { siteId: true },
    take: 101,
  });
  if (publications.length > 1)
    throw new DomainError("CMS_ANALYTICS_SITE_REQUIRED", 409);
  const selected = publications[0]?.siteId;
  if (!selected)
    throw new DomainError("CMS_ANALYTICS_ENTRY_NOT_PUBLISHED", 409);
  const site = await tx.cmsSite.findFirst({
    where: { ...tenant, id: selected, archivedAt: null },
  });
  const revision = await tx.cmsRevision.findFirst({
    where: { ...tenant, id: entry.publishedRevisionId, entryId },
  });
  const live = await liveRows(
    tx,
    scope,
    selected,
    { entryIds: [entryId] },
    { limit: 1 },
  );
  const path =
    site && revision && live.length ? pathOf(site, entry, revision.slug) : null;
  if (!site || !revision || !path)
    throw new DomainError("CMS_ANALYTICS_ENTRY_NOT_PUBLISHED", 409);
  const page = absoluteUrl(site.baseUrl, path);
  return {
    entryId,
    cmsSiteId: selected,
    page,
    fingerprint: hash([entry.version, revision.id, site.version, page]),
  };
}
export const cmsWebsiteAnalyticsRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/cms/articles/:articleId/analytics",
    {
      attachValidation: true,
      config: {
        rateLimit: { max: 30, timeWindow: "1 minute" },
        openApiResponse: "declared",
      },
      schema: websiteAttributionSchema,
    },
    async (req, reply) => {
      const { projectId, articleId } = z
        .object({ projectId: z.uuid(), articleId: z.uuid() })
        .parse(req.params);
      const raw = z
        .object({ cmsSiteId: z.uuid().optional() })
        .passthrough()
        .parse(req.query);
      const { cmsSiteId, ...parameters } = raw;
      if ("page" in parameters)
        throw new DomainError("CMS_ANALYTICS_PAGE_SERVER_CONTROLLED", 400);
      const query = websiteAnalyticsQuery.parse(parameters);
      const scope = await scopeFor(auth, req, projectId, CMS_READ);
      const current = await currentAnalyticsConsumer(scope, "cms", CMS_READ);
      const target = await scoped(scope.workspaceId, scope.projectId, (tx) =>
        publishedAnalyticsPage(tx, current, articleId, cmsSiteId),
      );
      const report = await readModuleWebsiteAnalytics(
        scope,
        "cms",
        CMS_READ,
        queryBinding(query),
        {
          ...query,
          page: target.page,
          dimension: "dimension" in parameters ? query.dimension : "source",
        },
      );
      const after = await scoped(scope.workspaceId, scope.projectId, (tx) =>
        publishedAnalyticsPage(tx, current, articleId, cmsSiteId),
      );
      if (target.fingerprint !== after.fingerprint)
        throw new DomainError("CMS_ANALYTICS_PUBLICATION_CHANGED", 409);
      await currentAnalyticsConsumer(scope, "cms", CMS_READ);
      reply.header("cache-control", "no-store");
      return {
        ...report,
        article: {
          id: articleId,
          cmsSiteId: target.cmsSiteId,
          url: target.page,
        },
      };
    },
  );
};
