import { canReadWebsiteAnalytics } from "../../platform/analytics/providers.ts";
import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { canReadSeoMatomoSummary } from "../../platform/analytics/summary.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  matchingSeoCmsSite,
  readSeoContentFacts,
  readSeoContentPerformance,
} from "./content-service.ts";
import { requestSeoTaskFromUi } from "./content-proposals.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  seoActionInput,
  seoHistoryQuery,
  seoSettings,
  seoSettingsPatch,
} from "./intelligence-contract.ts";
import { cancelSeoRun, requestSeoRun } from "./intelligence-queue.ts";
import {
  getSeoHistory,
  listSeoHistory,
  seoWebsiteStatus,
} from "./intelligence-reads.ts";
import {
  DEFAULT_SEO_PROVIDER,
  purgeSeoHistory,
  seoIdentity,
  seoSite,
  seoTenant,
} from "./intelligence-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { prepareGoogleInspection } from "./provider/google-http.ts";
import { changeSeoRecommendationStatus } from "./recommendation-store.ts";
import { seoReportKinds } from "./report-contract.ts";
import { readSeoReport } from "./report-service.ts";

const BASE = "/api/projects/:projectId/seo";
const WEBSITE = BASE + "/websites/:websiteId/intelligence";
const scopeIds = z.object({ projectId: z.uuid() });
const siteIds = scopeIds.extend({ websiteId: z.uuid() });
const recordIds = siteIds.extend({ id: z.uuid() });
const limits = (max: number) => ({
  config: { rateLimit: { max, timeWindow: "1 minute" } },
});

export const seoIntelligenceRoutes: RoutesContribution = ({ app, auth }) => {
  const scopeOf = (
    req: Parameters<typeof scopeFor>[1],
    permission = SEO_READ,
  ) => scopeFor(auth, req, scopeIds.parse(req.params).projectId, permission);

  app.post(BASE + "/reports/:kind", limits(35), async (req) => {
    const scope = await scopeOf(req);
    const { kind } = z
      .object({ kind: z.enum(seoReportKinds) })
      .parse(req.params);
    return readSeoReport(scope, kind, req.body ?? {});
  });

  app.get(WEBSITE + "/status", limits(45), async (req) =>
    seoWebsiteStatus(await scopeOf(req), siteIds.parse(req.params).websiteId),
  );
  app.get(
    WEBSITE + "/settings",
    limits(35),
    async (req) =>
      (
        await seoWebsiteStatus(
          await scopeOf(req, SEO_MANAGE),
          siteIds.parse(req.params).websiteId,
        )
      ).settings,
  );

  app.patch(WEBSITE + "/settings", limits(20), async (req) => {
    const scope = await scopeOf(req, SEO_MANAGE);
    const { websiteId } = siteIds.parse(req.params);
    const patch = seoSettingsPatch.parse(req.body);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireSeoAccess(tx, scope, SEO_MANAGE);
      const site = await seoSite(tx, scope, websiteId);
      const previous = seoSettings.parse(site.intelligence?.settings ?? {});
      const settings = seoSettings.parse({ ...previous, ...patch });
      if (settings.keywordRetentionDays > settings.retentionDays)
        throw new DomainError(
          "SEO_KEYWORD_RETENTION_EXCEEDS_AGGREGATE_RETENTION",
          400,
        );
      if (patch.analytics && !(await canReadWebsiteAnalytics(tx, scope, patch.analytics)))
        throw new DomainError("SEO_ANALYTICS_SITE_NOT_AVAILABLE", 400);
      if (
        patch.matomo &&
        !(await canReadSeoMatomoSummary(tx, scope, patch.matomo))
      )
        throw new DomainError("SEO_MATOMO_SITE_NOT_AVAILABLE", 400);
      if (
        patch.cmsSiteId &&
        !(await matchingSeoCmsSite(tx, scope, site.url, patch.cmsSiteId))
      )
        throw new DomainError("SEO_CMS_SITE_NOT_AVAILABLE", 400);
      if (settings.crawlEnabled) {
        const bound = site.properties.find(
          (p) => p.provider === DEFAULT_SEO_PROVIDER,
        );
        if (!bound) throw new DomainError("SEO_PROPERTY_NOT_LINKED", 404);
        prepareGoogleInspection({
          externalId: bound.propertyId,
          url: site.url,
        });
      }
      const key = { ...seoTenant(scope), websiteId };
      const values = { settings, updatedBy: scope.userId };
      await tx.seoWebsiteIntelligence.upsert({
        where: { workspaceId_projectId_websiteId: key },
        create: { ...key, ...values },
        update: values,
      });
      await purgeSeoHistory(tx, scope, websiteId);
      await audit(tx, scope, "seo.settings_updated", websiteId, {
        fields: Object.keys(patch),
      });
      return settings;
    });
  });

  app.post(WEBSITE + "/actions", limits(16), async (req) => {
    const scope = await scopeOf(req, SEO_MANAGE);
    const { websiteId } = siteIds.parse(req.params);
    const action = seoActionInput.parse(req.body);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      if (action.action === "cancel")
        return cancelSeoRun(tx, scope, websiteId, action.id);
      if (action.action === "task_propose")
        return requestSeoTaskFromUi(tx, scope, {
          websiteId,
          provider: DEFAULT_SEO_PROVIDER,
          id: action.id,
          auditRunId: action.auditRunId,
        });
      if (action.action === "recommendation_update") {
        const { identity } = await seoIdentity(
          tx,
          scope,
          websiteId,
          DEFAULT_SEO_PROVIDER,
          true,
        );
        return changeSeoRecommendationStatus(
          tx,
          scope,
          identity,
          action.id,
          action.status,
        );
      }
      return requestSeoRun(tx, scope, websiteId, action);
    });
  });

  for (const kind of ["audit", "report"] as const) {
    app.get(WEBSITE + "/" + kind + "s", limits(35), async (req) =>
      listSeoHistory(
        await scopeOf(req),
        siteIds.parse(req.params).websiteId,
        kind,
        seoHistoryQuery.parse(req.query),
      ),
    );
    app.get(WEBSITE + "/" + kind + "s/:id", limits(35), async (req) => {
      const { websiteId, id } = recordIds.parse(req.params);
      const input = z
        .object({
          limit: z.coerce.number().int().min(1).max(30).default(20),
          offset: z.coerce.number().int().min(0).max(400).default(0),
        })
        .parse(req.query);
      return getSeoHistory(
        await scopeOf(req),
        websiteId,
        kind,
        id,
        input.limit,
        input.offset,
      );
    });
  }
  app.get(WEBSITE + "/content", limits(30), async (req) => {
    const scope = await scopeOf(req);
    const { websiteId } = siteIds.parse(req.params);
    const query = seoHistoryQuery.parse(req.query);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireSeoAccess(tx, scope, SEO_READ);
      const site = await seoSite(tx, scope, websiteId);
      const settings = seoSettings.parse(site.intelligence?.settings ?? {});
      const entries = await readSeoContentFacts(tx, scope, site.url, {
        cmsSiteId: settings.cmsSiteId,
      });
      const start = query.cursor
        ? entries.findIndex((entry) => entry.entryId === query.cursor) + 1
        : 0;
      if (query.cursor && !start)
        throw new DomainError("SEO_CURSOR_INVALID", 400);
      const items = entries.slice(start, start + query.limit);
      return {
        items,
        nextCursor:
          start + items.length < entries.length ? items.at(-1)!.entryId : null,
      };
    });
  });
  app.get(WEBSITE + "/content/:id", limits(16), async (req) => {
    const { websiteId, id } = recordIds.parse(req.params);
    const query = z
      .object({
        includeKeywords: z
          .enum(["true", "false"])
          .transform((value) => value === "true")
          .optional(),
        preset: z
          .enum(["7", "28", "90"])
          .transform((value) => Number(value) as 7 | 28 | 90)
          .optional(),
      })
      .parse(req.query);
    return readSeoContentPerformance(await scopeOf(req), {
      websiteId,
      entryId: id,
      ...query,
    });
  });
};
