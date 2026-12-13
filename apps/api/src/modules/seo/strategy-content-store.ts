import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  seoPublishedBriefContent,
  seoPublishedContent,
} from "../cms/contract.ts";
import { matchingSeoCmsSite } from "./content-mapping.ts";
import { seoSettings } from "./intelligence-contract.ts";

import { requireSeoAccess } from "./gate.ts";
import { seoSite, seoTenant } from "./intelligence-store.ts";
import { keywordKey } from "./keyword-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import {
  briefDocument,
  type BriefDocument,
  type briefListQuery,
  type createBriefInput,
  type planBriefInput,
  type reviseBriefInput,
} from "./strategy-content-contract.ts";
import type { z } from "zod";

const filter = (scope: Scope, websiteId: string) => ({
  ...seoTenant(scope),
  websiteId,
});
type Brief = NonNullable<
  Awaited<ReturnType<DbTx["seoContentBrief"]["findFirst"]>>
>;
type Revision = NonNullable<
  Awaited<ReturnType<DbTx["seoContentBriefRevision"]["findFirst"]>>
>;
const revisionView = ({ version, document, createdAt }: Revision) => ({
  version,
  document: briefDocument.parse(document),
  createdAt,
});
const briefView = (row: Brief, current: Revision) => ({
  id: row.id,
  websiteId: row.websiteId,
  currentVersion: row.currentVersion,
  planStatus: row.planStatus,
  plannedAt: row.plannedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  document: revisionView(current).document,
});

export function briefIdentity(
  document: Pick<
    BriefDocument,
    "locale" | "primaryKeyword" | "targetUrl" | "kind"
  >,
) {
  return hash([
    document.locale,
    document.kind === "refresh"
      ? ["url", document.targetUrl]
      : ["keyword", keywordKey(document.primaryKeyword)],
  ]);
}

async function validateDocument(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  siteUrl: string,
  document: BriefDocument,
) {
  const targetUrl = document.targetUrl
    ? seoPageUrl(document.targetUrl, siteUrl)
    : undefined;
  if (
    (document.targetUrl && !targetUrl) ||
    document.internalLinks.some(({ url }) => !seoPageUrl(url, siteUrl))
  )
    throw new DomainError("SEO_BRIEF_URL_OUTSIDE_WEBSITE", 422);
  if (
    document.clusterId &&
    !(await tx.seoKeywordCluster.findFirst({
      where: { ...filter(scope, websiteId), id: document.clusterId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_KEYWORD_CLUSTER_NOT_FOUND", 404);
  return { ...document, ...(targetUrl ? { targetUrl } : {}) };
}

async function lookupBrief(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
) {
  const brief = await tx.seoContentBrief.findFirst({
    where: { ...filter(scope, websiteId), id: briefId },
  });
  if (!brief) throw new DomainError("SEO_BRIEF_NOT_FOUND", 404);
  return brief;
}

async function lookupRevision(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  version: number,
) {
  const revision = await tx.seoContentBriefRevision.findFirst({
    where: { ...filter(scope, websiteId), briefId, version },
  });
  if (!revision) throw new DomainError("SEO_BRIEF_VERSION_NOT_FOUND", 404);
  return revision;
}

export async function listContentBriefs(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  query: z.output<typeof briefListQuery>,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  const where = filter(scope, websiteId);
  const capped = Boolean(query.query || query.locale);
  const briefWhere = {
    ...where,
    ...(query.status ? { planStatus: query.status } : {}),
  };
  const [rows, count] = await Promise.all([
    tx.seoContentBrief.findMany({
      where: briefWhere,
      orderBy: [
        { plannedAt: { sort: "asc", nulls: "last" } },
        { updatedAt: "desc" },
        { id: "asc" },
      ],
      skip: capped ? 0 : query.offset,
      take: capped ? 500 : query.limit,
    }),
    tx.seoContentBrief.count({ where: briefWhere }),
  ]);
  const revisions = rows.length
    ? await tx.seoContentBriefRevision.findMany({
        where: {
          ...where,
          OR: rows.map(({ id, currentVersion }) => ({
            briefId: id,
            version: currentVersion,
          })),
        },
      })
    : [];
  const byId = new Map(
    revisions.map((revision) => [revision.briefId, revision]),
  );
  const items = rows.flatMap((row) => {
    const revision = byId.get(row.id);
    if (!revision) return [];
    const view = briefView(row, revision);
    if (query.locale && query.locale !== view.document.locale) return [];
    const term = query.query && keywordKey(query.query);
    return term &&
      ![view.document.topic, view.document.primaryKeyword].some((value) =>
        keywordKey(value).includes(term),
      )
      ? []
      : [view];
  });
  return {
    items: capped
      ? items.slice(query.offset, query.offset + query.limit)
      : items,
    total: capped ? items.length : count,
    partial: capped && count > rows.length,
  };
}

export async function getContentBrief(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  options: { includeCms?: boolean } = {},
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const row = await lookupBrief(tx, scope, websiteId, briefId);
  const revisions = await tx.seoContentBriefRevision.findMany({
    where: {
      ...filter(scope, websiteId),
      briefId,
      version: { lte: row.currentVersion },
    },
    orderBy: { version: "desc" },
    take: 100,
  });
  const current = revisions[0];
  if (!current) throw new DomainError("SEO_BRIEF_VERSION_NOT_FOUND", 404);
  const brief = briefView(row, current);
  const publishedUrl = options.includeCms
    ? await briefPublishedUrl(tx, scope, site, brief)
    : null;
  return {
    brief: { ...brief, publishedUrl },
    revisions: revisions.map(revisionView),
  };
}

async function briefPublishedUrl(
  tx: DbTx,
  scope: Scope,
  site: Awaited<ReturnType<typeof seoSite>>,
  brief: ReturnType<typeof briefView>,
) {
  const settings = seoSettings.parse(site.intelligence?.settings ?? {});
  const cms = await matchingSeoCmsSite(tx, scope, site.url, settings.cmsSiteId);
  if (!cms) return null;
  const { locale, targetUrl } = brief.document;
  const linked = await seoPublishedBriefContent(tx, scope, cms.id, {
    briefId: brief.id,
    locale,
  });
  const linkedUrl = linked && seoPageUrl(linked.url, site.url);
  if (linkedUrl) return linkedUrl;
  if (!targetUrl) return null;
  const published = await seoPublishedContent(tx, scope, cms.id, {
    limit: 100,
  });
  return published.some(
    (entry) =>
      entry.locale === locale &&
      entry.lastPublishedAt &&
      seoPageUrl(entry.url, site.url) === targetUrl,
  )
    ? targetUrl
    : null;
}

export async function getContentBriefRevision(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  version: number,
) {
  await requireSeoAccess(tx, scope, SEO_READ, "professional");
  await seoSite(tx, scope, websiteId);
  return revisionView(
    await lookupRevision(tx, scope, websiteId, briefId, version),
  );
}

export async function getCurrentBriefRevision(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  version: number,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  await tx.$queryRaw`SELECT id FROM "SeoContentBrief"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "websiteId" = ${websiteId}::uuid AND id = ${briefId}::uuid FOR UPDATE`;
  const row = await lookupBrief(tx, scope, websiteId, briefId);
  if (row.currentVersion !== version || row.planStatus === "archived")
    throw new DomainError("SEO_BRIEF_VERSION_CHANGED", 409);
  const revision = await lookupRevision(tx, scope, websiteId, briefId, version);
  return { brief: briefView(row, revision), site };
}

async function lockIdentity(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  identityKey: string,
) {
  const key = `seo:content-brief:${scope.workspaceId}:${scope.projectId}:${websiteId}:${identityKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function createContentBrief(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: z.output<typeof createBriefInput>,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const document = await validateDocument(
    tx,
    scope,
    websiteId,
    site.url,
    input.document,
  );
  const identityKey = briefIdentity(document);
  const where = filter(scope, websiteId);
  await lockIdentity(tx, scope, websiteId, identityKey);
  if (
    await tx.seoContentBrief.findFirst({
      where: { ...where, identityKey },
      select: { id: true },
    })
  )
    throw new DomainError("SEO_BRIEF_DUPLICATE", 409);
  const row = await tx.seoContentBrief.create({
    data: {
      ...where,
      identityKey,
      createdByUserId: scope.userId,
      planStatus: input.planStatus,
      plannedAt: input.plannedAt ? new Date(input.plannedAt) : null,
    },
  });
  const revision = await tx.seoContentBriefRevision.create({
    data: {
      ...where,
      briefId: row.id,
      version: 1,
      document,
      createdByUserId: scope.userId,
    },
  });
  await audit(tx, scope, "seo.content_brief.created", row.id, {
    websiteId,
    version: 1,
  });
  return briefView(row, revision);
}

export async function reviseContentBrief(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  input: z.output<typeof reviseBriefInput>,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  const site = await seoSite(tx, scope, websiteId);
  const row = await lookupBrief(tx, scope, websiteId, briefId);
  const document = await validateDocument(
    tx,
    scope,
    websiteId,
    site.url,
    input.document,
  );
  const where = filter(scope, websiteId);
  const identityKey = briefIdentity(document);
  await lockIdentity(tx, scope, websiteId, identityKey);
  if (
    await tx.seoContentBrief.findFirst({
      where: { ...where, identityKey, id: { not: briefId } },
      select: { id: true },
    })
  )
    throw new DomainError("SEO_BRIEF_DUPLICATE", 409);
  const version = input.expectedVersion + 1;
  const updated = await tx.seoContentBrief.updateMany({
    where: {
      ...where,
      id: briefId,
      currentVersion: input.expectedVersion,
      planStatus: { not: "archived" },
    },
    data: { currentVersion: version, identityKey },
  });
  if (updated.count !== 1)
    throw new DomainError("SEO_BRIEF_VERSION_CHANGED", 409);
  const revision = await tx.seoContentBriefRevision.create({
    data: {
      ...where,
      briefId,
      version,
      document,
      createdByUserId: scope.userId,
    },
  });
  await audit(tx, scope, "seo.content_brief.revised", briefId, {
    websiteId,
    version,
  });
  return briefView(await lookupBrief(tx, scope, websiteId, row.id), revision);
}

export async function updateContentBriefPlan(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  briefId: string,
  input: z.output<typeof planBriefInput>,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE, "professional");
  await seoSite(tx, scope, websiteId);
  const row = await lookupBrief(tx, scope, websiteId, briefId);
  const updated = await tx.seoContentBrief.update({
    where: { id: row.id },
    data: {
      planStatus: input.planStatus,
      ...(input.plannedAt !== undefined
        ? { plannedAt: input.plannedAt ? new Date(input.plannedAt) : null }
        : {}),
    },
  });
  const current = await lookupRevision(
    tx,
    scope,
    websiteId,
    briefId,
    updated.currentVersion,
  );
  await audit(tx, scope, "seo.content_brief.planned", briefId, {
    websiteId,
    planStatus: input.planStatus,
    plannedAt: updated.plannedAt?.toISOString() ?? null,
  });
  return briefView(updated, current);
}
